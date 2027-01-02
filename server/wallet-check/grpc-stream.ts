import { connect, constants } from "node:http2";
import type { LookupFunction } from "node:net";

import type { WalletNoAnswerReason } from "@/domain";
import { publicLookup } from "./public-address";

/**
 * One call to a light wallet server and everything it streams back, over plain HTTP/2. The server's
 * own words on an error are dropped here: they are a stranger's text, and nothing prints them.
 */
const SERVICE = "/cash.z.wallet.sdk.rpc.CompactTxStreamer";
const USER_AGENT = "shieldedscan-wallet-check/1 (+https://shieldedscan.xyz/wallet-servers)";
const FRAME_HEADER_BYTES = 5;

/** Why there is no answer to judge, in our words, from the list the page and the API have words for. */
export type NoAnswerReason = Exclude<WalletNoAnswerReason, "unsteady">;

export class NoAnswer extends Error {
  constructor(readonly reason: NoAnswerReason) {
    super(reason);
  }
}

export interface ServerAddress {
  host: string;
  port: number;
}

export interface CallLimits {
  timeoutMs: number;
  maxBytes: number;
}

export interface Streamed {
  body: Buffer;
  /** From the start of the connection to the first byte of the answer. */
  firstByteMs: number;
}

export interface CallOptions extends CallLimits {
  /** For tests, which run a server on this machine. */
  lookup?: LookupFunction;
  ca?: string;
}

/**
 * For each address of a server that has several. Node allows 250 ms, which a server on another
 * continent does not meet: it would be called unreachable for being far away. Short enough that two
 * dead addresses still leave time for a third.
 */
export const CONNECT_ATTEMPT_MS = 2_500;

export function callServer(
  { host, port }: ServerAddress,
  method: string,
  message: Buffer,
  { timeoutMs, maxBytes, lookup = publicLookup, ca }: CallOptions,
): Promise<Streamed> {
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    let firstByteMs: number | null = null;
    let httpStatus = 0;
    let grpcStatus: string | null = null;
    // A variable, because the HTTP/2 types do not list `autoSelectFamilyAttemptTimeout`, which Node passes on.
    const toServer = {
      servername: host,
      lookup,
      autoSelectFamilyAttemptTimeout: CONNECT_ATTEMPT_MS,
      settings: { enablePush: false },
      ...(ca === undefined ? {} : { ca }),
    };
    const session = connect(`https://${host}:${port}`, toServer);
    const finish = (settle: () => void): void => {
      clearTimeout(timer);
      // Not `close()`, which waits for a server that may never hang up.
      session.destroy();
      settle();
    };
    const fail = (reason: NoAnswerReason): void => finish(() => reject(new NoAnswer(reason)));
    const timer = setTimeout(() => fail("timeout"), timeoutMs);
    session.on("error", () => fail("unreachable"));
    const request = session.request({
      [constants.HTTP2_HEADER_METHOD]: "POST",
      [constants.HTTP2_HEADER_PATH]: `${SERVICE}/${method}`,
      "content-type": "application/grpc",
      "user-agent": USER_AGENT,
      te: "trailers",
    });
    const readStatus = (headers: Readonly<Record<string, unknown>>): void => {
      const status = headers["grpc-status"];
      if (status !== undefined) grpcStatus = String(status);
    };
    request.on("response", (headers) => {
      httpStatus = Number(headers[constants.HTTP2_HEADER_STATUS]);
      readStatus(headers);
    });
    request.on("trailers", readStatus);
    request.on("data", (part: Buffer) => {
      firstByteMs ??= performance.now() - started;
      size += part.length;
      if (size > maxBytes) fail("oversize");
      else parts.push(part);
    });
    request.on("error", () => fail("unreachable"));
    request.on("end", () => {
      if (httpStatus !== 200 || grpcStatus !== "0") fail("refused");
      else
        finish(() =>
          resolve({
            body: Buffer.concat(parts),
            firstByteMs: Math.round(firstByteMs ?? performance.now() - started),
          }),
        );
    });
    const header = Buffer.alloc(FRAME_HEADER_BYTES);
    header.writeUInt32BE(message.length, 1);
    request.end(Buffer.concat([header, message]));
  });
}
