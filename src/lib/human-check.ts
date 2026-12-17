import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { clientNetwork, connectionAddress, isBehindCloudflare } from "./client-address";
import { checkPage, checkPagePolicy } from "./human-check-page";
import { HumanCheckTokens, PASS_SECONDS, keepsMoving } from "./human-check-token";
import { isLinkPreviewAgent, linkPreviewDocument } from "./link-preview";
import { BASE_SECURITY_HEADERS } from "./security-headers";

/**
 * The browser check: pages that exist in the millions are opened only by a browser that has done
 * a moment's work, which a reader never notices and a bulk crawl pays for at every address.
 *
 * It looks at nothing about the visitor and keeps nothing: a puzzle, and a signed cookie saying
 * it was solved. It does not tell people from programs; a program that runs the script passes,
 * and then meets the per-address limits.
 *
 * Off unless `HUMAN_CHECK_SECRET` is set, so local work, CI and self-hosted copies never meet it.
 * The pass is a `__Host-` cookie, so a site that turns this on must be served over https.
 */

/** `__Host-`: the browser accepts it only from this exact host over https. */
export const PASS_COOKIE = "__Host-browser-check";
/** Carries the answer. A custom header, so another site cannot send one without asking first. */
const ANSWER_HEADER = "x-human-check";
const MIN_SECRET_LENGTH = 32;

/** The pages under /cross-chain that are not one transfer. A test holds this to the routes. */
export const CROSS_CHAIN_PAGES: ReadonlySet<string> = new Set(["flows", "protocols", "tokens"]);

const SHARE_IMAGE = /^\/[^/]+\/[^/]+\/opengraph-image(?:-\w+)?$/;

/** One page per identifier, or a later page of any list. Never the API, images or plain pages. */
export function isCheckedPath(pathname: string, search: URLSearchParams): boolean {
  if (pathname === "/" || /^\/api(?:\/|$)/.test(pathname) || SHARE_IMAGE.test(pathname)) {
    return false;
  }
  if (search.has("before") || search.has("after")) return true;
  // Decoded and with doubled slashes folded, so neither is a way round should anything behind
  // the proxy normalise them.
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // Malformed escapes name no page; judge the path as it came.
  }
  path = path.replace(/\/{2,}/g, "/");
  if (/^\/(?:tx|block|address)\/./.test(path)) return true;
  const transfer = /^\/cross-chain\/([^/]+)/.exec(path);
  return transfer !== null && !CROSS_CHAIN_PAGES.has(transfer[1]!);
}

let current: { secret: string; tokens: HumanCheckTokens } | undefined;
const said = new Set<string>();

/** Says once per process why the check is letting everyone through. */
function sayOff(reason: string): null {
  if (!said.has(reason)) {
    said.add(reason);
    console.warn(`browser check off: ${reason}`);
  }
  return null;
}

/** The signer for the configured secret, or null when the check is off. */
function configuredTokens(): HumanCheckTokens | null {
  const secret = process.env.HUMAN_CHECK_SECRET ?? "";
  if (secret === "") return sayOff("HUMAN_CHECK_SECRET is not set");
  if (secret.length < MIN_SECRET_LENGTH) {
    return sayOff(`HUMAN_CHECK_SECRET is shorter than ${MIN_SECRET_LENGTH} characters`);
  }
  if (current?.secret !== secret) current = { secret, tokens: new HumanCheckTokens(secret) };
  return current.tokens;
}

/**
 * Every answer of the check itself. No cache may keep one: a stored challenge would be served to
 * people who passed, a stored pass to people who did not. The pass is only ever set here, never
 * on a page, so pages stay shared. All three names, because each cache reads its own.
 */
function answer(status: number, body: string | null = null, extra: Record<string, string> = {}) {
  return new NextResponse(body, {
    status,
    headers: {
      ...Object.fromEntries(BASE_SECURITY_HEADERS.map(({ key, value }) => [key, value])),
      "Cache-Control": "no-store",
      "CDN-Cache-Control": "no-store",
      "Netlify-CDN-Cache-Control": "no-store",
      ...extra,
    },
  });
}

/** Nothing may load or run unless a page says otherwise. */
const HTML = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

/** The check's answer to a request, or null to let it through. */
export async function humanCheck(request: NextRequest): Promise<NextResponse | null> {
  if (!isCheckedPath(request.nextUrl.pathname, request.nextUrl.searchParams)) return null;
  const tokens = configuredTokens();
  // TEMPORARY, see `isBehindCloudflare`: there the address to sign for would be Cloudflare's.
  if (tokens === null || isBehindCloudflare(request.headers)) return null;

  const { method } = request;
  if (
    (method === "GET" || method === "HEAD") &&
    isLinkPreviewAgent(request.headers.get("user-agent"))
  ) {
    return answer(
      200,
      method === "HEAD" ? null : linkPreviewDocument(request.nextUrl.pathname),
      HTML,
    );
  }

  const address = connectionAddress(request.headers);
  // Signed for nobody in particular, one pass would open the site for everyone who copied it, and
  // look like a working check. Open and said aloud is the safer failure, as in `crawl-guard.ts`.
  if (address === null) return sayOff("the platform reported no connection address");
  const network = clientNetwork(address);

  const now = Math.floor(Date.now() / 1000);
  const pass = await tokens.readPass(request.cookies.get(PASS_COOKIE)?.value, network, now);

  const sent = method === "POST" ? request.headers.get(ANSWER_HEADER) : null;
  if (sent === "confirm" && pass.state !== "refused") {
    return answer(pass.state === "valid" ? 204 : 403);
  }
  if (sent !== null) {
    // Solved, or confirmed, from another network than it was asked of: the address changed on the
    // way. The puzzle for the new one goes back, so the page can go on without reloading.
    if (!(await tokens.isSolved(sent, network, now))) {
      return answer(409, await tokens.challenge(network, now), { "Content-Type": "text/plain" });
    }
    // Written as a header, not through `cookies.set`, which repeats the value in a header that
    // scripts can read and so undoes HttpOnly.
    return answer(204, null, {
      "Set-Cookie": `${PASS_COOKIE}=${await tokens.issuePass(network, now, pass)}; Path=/; Max-Age=${PASS_SECONDS}; Secure; HttpOnly; SameSite=Lax`,
    });
  }
  if (pass.state === "valid") return null;

  // Any method: a page also renders for a POST. Next's router meets an answer that is not its own
  // format by loading the address as a page, so a click inside the site lands here too.
  return answer(
    403,
    method === "HEAD" ? null : checkPage(await tokens.challenge(network, now), keepsMoving(pass)),
    {
      ...HTML,
      "X-Robots-Tag": "noindex",
      "Content-Security-Policy": await checkPagePolicy(),
    },
  );
}
