import { request } from "node:https";
import { TLSSocket } from "node:tls";
import { sha256Hex } from "./verify";

/**
 * Asks an enclave for an attestation document: `POST <hub>/attestation` with `{"nonce": …}`, the
 * route Caution's enclaves serve. The TLS certificate is read from the socket that carried this
 * very request, because the document's binding is only worth checking against the connection we
 * actually used; a second request could reach another server.
 */

export interface TransportAnswer {
  status: number;
  body: Buffer;
  /** SHA-256 of the certificate the server presented on this connection; null if none was read. */
  peerCertSha256: string | null;
}

/** One POST; rejects with `TransportTimeout` past `timeoutMs`, or a network error. */
export type Transport = (url: URL, body: string, timeoutMs: number) => Promise<TransportAnswer>;

export class TransportTimeout extends Error {}

/** A document is ~9 KB in base64 plus a ~3 KB manifest; anything far past that is not one. */
export const MAX_RESPONSE_BYTES = 128 * 1024;

/** Node's HTTPS client on a fresh connection (no keep-alive agent), so the socket is this request's. */
export const httpsTransport: Transport = (url, body, timeoutMs) =>
  new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        agent: false,
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      },
      (res) => {
        const cert =
          res.socket instanceof TLSSocket ? res.socket.getPeerX509Certificate() : undefined;
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) {
            req.destroy(new Error("response too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks),
            peerCertSha256: cert ? sha256Hex(cert.raw) : null,
          }),
        );
        res.on("error", reject);
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new TransportTimeout("timed out")));
    req.on("error", reject);
    req.end(body);
  });

export type FetchOutcome =
  | {
      ok: true;
      document: Uint8Array;
      peerCertSha256: string | null;
      /** The manifest's source commit, kept only if it is 40 hex: it is unsigned text. */
      claimedCommit: string | null;
    }
  | {
      ok: false;
      reason: "timeout" | "connection-error" | "http-error" | "malformed-response";
      peerCertSha256: string | null;
    };

export async function fetchAttestation(
  attestationUrl: URL,
  nonceBase64: string,
  transport: Transport,
  timeoutMs: number,
): Promise<FetchOutcome> {
  let answer: TransportAnswer;
  try {
    answer = await transport(attestationUrl, JSON.stringify({ nonce: nonceBase64 }), timeoutMs);
  } catch (error) {
    const reason = error instanceof TransportTimeout ? "timeout" : "connection-error";
    return { ok: false, reason, peerCertSha256: null };
  }
  const { peerCertSha256 } = answer;
  if (answer.status !== 200) return { ok: false, reason: "http-error", peerCertSha256 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer.body.toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed-response", peerCertSha256 };
  }
  const body = parsed as { document?: unknown; manifest?: unknown } | null;
  const encoded = body?.document;
  if (typeof encoded !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    return { ok: false, reason: "malformed-response", peerCertSha256 };
  }
  return {
    ok: true,
    document: new Uint8Array(Buffer.from(encoded, "base64")),
    peerCertSha256,
    claimedCommit: manifestCommit(body?.manifest),
  };
}

/** `manifest.app_source.commit`, the one manifest field shown, as "the endpoint says". */
export function manifestCommit(manifest: unknown): string | null {
  const source = (manifest as { app_source?: { commit?: unknown } } | null)?.app_source;
  const commit = source?.commit;
  return typeof commit === "string" && /^[0-9a-f]{40}$/.test(commit) ? commit : null;
}
