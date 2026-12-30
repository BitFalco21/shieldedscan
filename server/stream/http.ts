import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isOneOf } from "@/domain";
import { forwardedClient } from "../mcp-limits";
import { retryLine, type Clients } from "./clients";
import { channelSet, eventBody, type ChannelSet, type EventLog } from "./event-log";
import { CHANNELS, type ResetEvent } from "./events";
import type { Feed } from "./feed";

export const STREAM_PATH = "/v1/stream";
/** The health check fails once either channel has not been read for this long. */
export const HEALTHY_READ_SEC = 30;

export interface StreamServerDeps {
  log: EventLog;
  feed: Feed;
  clients: Clients;
  /** Unix seconds. */
  now: () => number;
  /** True once the process has been told to stop. */
  stopping: () => boolean;
}

/** The headers of every answer: readable from any page, kept by no cache. */
const COMMON_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "Retry-After, X-Request-Id",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const STREAM_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  // `no-transform`: a proxy that compresses a stream holds events back.
  "Cache-Control": "no-store, no-transform",
};

class BadRequest extends Error {
  constructor(
    readonly code: "invalid_parameter" | "unknown_parameter",
    message: string,
  ) {
    super(message);
  }
}

/** The channels asked for and the id in the address, or a `BadRequest`: never a wider answer. */
export function parseQuery(query: URLSearchParams): { set: ChannelSet; lastEventId: string } {
  for (const name of new Set(query.keys())) {
    if (name !== "channels" && name !== "lastEventId") {
      throw new BadRequest(
        "unknown_parameter",
        "unknown parameter; this endpoint accepts channels, lastEventId",
      );
    }
    if (query.getAll(name).length > 1) {
      throw new BadRequest("invalid_parameter", `${name} may be given once`);
    }
  }
  const lastEventId = query.get("lastEventId") ?? "";
  const raw = query.get("channels");
  if (raw === null) return { set: channelSet(CHANNELS), lastEventId };
  const names = raw.split(",");
  const known = names.flatMap((name) => (isOneOf(CHANNELS, name) ? [name] : []));
  if (known.length !== names.length) {
    throw new BadRequest(
      "invalid_parameter",
      `channels: ${CHANNELS.join(" and ")}, separated by a comma`,
    );
  }
  return { set: channelSet(known), lastEventId };
}

export function createStreamServer(deps: StreamServerDeps): Server {
  const server = createServer((req, res) => {
    try {
      answer(deps, req, res);
    } catch (error) {
      if (error instanceof BadRequest) sendError(deps, res, 400, error.code, error.message);
      else {
        console.error(`stream: request failed: ${error instanceof Error ? error.message : "?"}`);
        if (res.headersSent) res.destroy();
        else sendError(deps, res, 500, "internal", "internal error");
      }
    }
  });
  // Longer than the proxy keeps an idle connection, so that it is never the one to find it closed.
  server.keepAliveTimeout = 130_000;
  return server;
}

function answer(deps: StreamServerDeps, req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? "/", "http://stream");
  if (url.pathname === "/health") return health(deps, res);
  if (url.pathname !== STREAM_PATH) {
    return sendError(deps, res, 404, "not_found", `this service answers ${STREAM_PATH} only`);
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      ...COMMON_HEADERS,
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Accept, Cache-Control, Last-Event-ID",
      "Access-Control-Max-Age": "86400",
    });
    res.end();
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD, OPTIONS");
    return sendError(deps, res, 405, "method_not_allowed", "this API is read-only");
  }
  const { set, lastEventId } = parseQuery(url.searchParams);
  if (req.method === "HEAD") {
    res.writeHead(200, { ...COMMON_HEADERS, ...STREAM_HEADERS, "X-Request-Id": randomUUID() });
    res.end();
    return;
  }
  if (deps.stopping() || !deps.feed.ready) {
    return sendError(deps, res, 503, "upstream_unavailable", "the stream is starting", 5);
  }
  const forwarded = req.headers["x-forwarded-for"];
  const address = forwardedClient(Array.isArray(forwarded) ? forwarded.join(",") : forwarded);
  const refused = deps.clients.refusal(address);
  if (refused) {
    const code = refused.status === 429 ? "rate_limited" : "upstream_unavailable";
    return sendError(deps, res, refused.status, code, refused.message, refused.retryAfter);
  }
  // A browser repeats the address it was opened with beside the newer header, so the header wins.
  const header = req.headers["last-event-id"];
  greet(deps, res, address, set, (Array.isArray(header) ? header[0] : header) || lastEventId);
}

function greet(
  { log, feed, clients, now }: StreamServerDeps,
  res: ServerResponse,
  address: string,
  set: ChannelSet,
  lastEventId: string,
): void {
  const at = now();
  const resume = lastEventId === "" ? null : log.resume(lastEventId, set);
  const resumed = resume !== null && "position" in resume;
  const position = resumed ? resume.position : log.last;
  const id = `id: ${log.idAt(position, set)}\n`;
  const hello = eventBody("hello", feed.hello(set.channels, position, resumed, at));
  let greeting = retryLine("ordinary");
  if (resume !== null && "reset" in resume) {
    // The new id comes with the reset, not before it: a client cut between the two then asks with its
    // old id again, instead of continuing without ever having been told.
    const reset: ResetEvent = { reason: resume.reset };
    greeting += `${hello}${id}${eventBody("reset", reset)}`;
  } else greeting += `${id}${hello}`;

  res.writeHead(200, { ...COMMON_HEADERS, ...STREAM_HEADERS, "X-Request-Id": randomUUID() });
  const blocked = !res.write(greeting);
  clients.add(res, address, set, position, blocked, at);
}

/** Read by the container's own check and never routed from outside. Counts only. */
function health({ log, feed, clients, now, stopping }: StreamServerDeps, res: ServerResponse) {
  const ok = !stopping() && feed.readAt !== null && now() - feed.readAt <= HEALTHY_READ_SEC;
  res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok, connections: clients.size, eventsKept: log.size }));
}

function sendError(
  { now }: StreamServerDeps,
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  retryAfter?: number,
): void {
  const requestId = randomUUID();
  res.writeHead(status, {
    ...COMMON_HEADERS,
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Request-Id": requestId,
    ...(retryAfter === undefined ? {} : { "Retry-After": String(retryAfter) }),
  });
  res.end(JSON.stringify({ error: { code, message }, requestId, asOf: now() }));
}
