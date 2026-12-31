import { randomUUID } from "node:crypto";
import {
  createServer,
  ServerResponse,
  type IncomingMessage,
  type Server,
  type ServerOptions,
} from "node:http";
import type { Duplex } from "node:stream";
import { isOneOf } from "@/domain";
import { CHAIN_NETWORK } from "../chain-network";
import { forwardedClient } from "../mcp-limits";
import { NETWORK_HEADER } from "../v1/http";
import type { Clients } from "./clients";
import { retryLine, SseConnection } from "./connection";
import { channelSet, type ChannelSet, type EventLog } from "./event-log";
import { DEFAULT_CHANNELS, SERVED_CHANNELS, type ResetEvent } from "./events";
import type { Feed } from "./feed";
import type { Format } from "./format";
import { DecodeBudget, parseWatch, WatchError } from "./watch-command";
import { acceptWebSocket, type WebSocketConnection } from "./websocket";

export const STREAM_PATH = "/v1/stream";
/** The health check fails once the blocks or the pending transactions have not been read for this long. */
export const HEALTHY_READ_SEC = 30;
/** And once any of what is read beside them has been late for this long. */
export const HEALTHY_LATE_SEC = 120;

export interface StreamServerDeps {
  log: EventLog;
  feed: Feed;
  clients: Clients;
  /** Unix seconds. */
  now: () => number;
  /** True once the process has been told to stop. */
  stopping: () => boolean;
  /** For how many seconds we have been waiting for what a block did, and for what is pending. */
  late: () => { addresses: number; mined: number; payments: number };
}

/** The headers of every answer: readable from any page, kept by no cache. */
const COMMON_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": `Retry-After, X-Request-Id, ${NETWORK_HEADER}`,
  [NETWORK_HEADER]: CHAIN_NETWORK,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const STREAM_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  // `no-transform`: a proxy that compresses a stream holds events back.
  "Cache-Control": "no-store, no-transform",
};

/** An answer that is not a stream. */
class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

/** The channels asked for and the id in the address, or a `Refusal`: never a wider answer. */
export function parseQuery(query: URLSearchParams): { set: ChannelSet; lastEventId: string } {
  for (const name of new Set(query.keys())) {
    if (name !== "channels" && name !== "lastEventId") {
      throw new Refusal(
        400,
        "unknown_parameter",
        "unknown parameter; this endpoint accepts channels, lastEventId",
      );
    }
    if (query.getAll(name).length > 1) {
      throw new Refusal(400, "invalid_parameter", `${name} may be given once`);
    }
  }
  const lastEventId = query.get("lastEventId") ?? "";
  const raw = query.get("channels");
  if (raw === null) return { set: channelSet(DEFAULT_CHANNELS), lastEventId };
  const names = raw.split(",");
  const known = names.flatMap((name) => (isOneOf(SERVED_CHANNELS, name) ? [name] : []));
  if (known.length !== names.length) {
    throw new Refusal(
      400,
      "invalid_parameter",
      `channels: ${SERVED_CHANNELS.join(", ")}, separated by commas`,
    );
  }
  if (known.includes("mined") && !known.includes("blocks")) {
    const why = "mined needs the blocks channel beside it: that one tells which blocks were undone";
    throw new Refusal(400, "invalid_parameter", why);
  }
  return { set: channelSet(known), lastEventId };
}

export function createStreamServer(deps: StreamServerDeps): Server {
  const budget = new DecodeBudget(deps.now);
  // Newer than the Node types we build with.
  const options: ServerOptions & { shouldUpgradeCallback: (req: IncomingMessage) => boolean } = {
    // Any other upgrade, such as the `h2c` some clients offer, is an ordinary request.
    shouldUpgradeCallback: (req) => req.headers.upgrade?.toLowerCase() === "websocket",
  };
  const server = createServer(options, (req, res) => {
    orRefuse(deps, res, () => answer(deps, req, res));
  });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => undefined);
    const res = new ServerResponse(req);
    orRefuse(deps, res, () => upgrade(deps, budget, req, socket, head), socket);
  });
  // Longer than the proxy keeps an idle connection, so that it is never the one to find it closed.
  server.keepAliveTimeout = 130_000;
  return server;
}

/** Runs `handle`, and answers in its place when it throws. `socket`: one that was to be upgraded. */
function orRefuse(
  { now }: StreamServerDeps,
  res: ServerResponse,
  handle: () => void,
  socket?: Duplex,
): void {
  try {
    handle();
  } catch (error) {
    if (!(error instanceof Refusal)) {
      console.error(`stream: request failed: ${error instanceof Error ? error.message : "?"}`);
      if (res.headersSent) {
        res.destroy();
        return;
      }
    }
    if (socket !== undefined) {
      // The server hands an upgrade the bare socket; this writes one last answer on it.
      res.assignSocket(socket as Parameters<ServerResponse["assignSocket"]>[0]);
      res.shouldKeepAlive = false;
      // Destroyed as well: a caller that never closes its side would hold the socket.
      res.once("finish", () => socket.end(() => socket.destroy()));
    }
    sendError(res, now(), error instanceof Refusal ? error : null);
  }
}

/** Where a request wants to start, or a `Refusal`. */
interface Start {
  set: ChannelSet;
  lastEventId: string;
  /** Of the caller; used as a key and never written anywhere. */
  address: string;
}

function urlOf(req: IncomingMessage): URL {
  const url = new URL(req.url ?? "/", "http://stream");
  if (url.pathname !== STREAM_PATH && url.pathname !== "/health") {
    throw new Refusal(404, "not_found", `this service answers ${STREAM_PATH} only`);
  }
  return url;
}

function startOf({ feed, clients, stopping }: StreamServerDeps, req: IncomingMessage): Start {
  const { set, lastEventId } = parseQuery(urlOf(req).searchParams);
  if (stopping() || !feed.isReady(set.channels)) {
    throw new Refusal(503, "upstream_unavailable", "the stream is starting", {
      "Retry-After": "5",
    });
  }
  const forwarded = req.headers["x-forwarded-for"];
  const address = forwardedClient(Array.isArray(forwarded) ? forwarded.join(",") : forwarded);
  if (clients.isFull(address)) {
    const message = "every stream place is taken; retry later";
    throw new Refusal(503, "upstream_unavailable", message, { "Retry-After": "60" });
  }
  // A browser repeats the address it was opened with beside the newer header, so the header wins.
  const header = req.headers["last-event-id"];
  const newest = (Array.isArray(header) ? header[0] : header) || lastEventId;
  return { set, lastEventId: newest, address };
}

function answer(deps: StreamServerDeps, req: IncomingMessage, res: ServerResponse): void {
  const url = urlOf(req);
  if (url.pathname === "/health") return health(deps, res);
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
    throw new Refusal(405, "method_not_allowed", "this API is read-only", {
      Allow: "GET, HEAD, OPTIONS",
    });
  }
  const streamHeaders = { ...COMMON_HEADERS, ...STREAM_HEADERS, "X-Request-Id": randomUUID() };
  if (req.method === "HEAD") {
    parseQuery(url.searchParams);
    res.writeHead(200, streamHeaders);
    res.end();
    return;
  }
  const start = startOf(deps, req);
  const connection = new SseConnection(res);
  const { frames, position, at } = greeting(deps, start, connection.format);
  res.writeHead(200, streamHeaders);
  const blocked = !connection.write([Buffer.from(retryLine("lifetime")), ...frames]);
  deps.clients.add(connection, start.address, start.set, position, blocked, at);
}

function upgrade(
  deps: StreamServerDeps,
  budget: DecodeBudget,
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
): void {
  if (urlOf(req).pathname !== STREAM_PATH) {
    throw new Refusal(404, "not_found", `this service answers ${STREAM_PATH} only`);
  }
  const start = startOf(deps, req);
  acceptWebSocket(req, socket, head, (connection) => {
    const { frames, position, at } = greeting(deps, start, connection.format);
    const blocked = !connection.write(frames);
    listen(deps, budget, connection, start, position, blocked, at);
  });
}

/** Registers a WebSocket and follows what it asks for. */
function listen(
  { clients }: StreamServerDeps,
  budget: DecodeBudget,
  connection: WebSocketConnection,
  { address, set }: Start,
  position: number,
  blocked: boolean,
  at: number,
): void {
  const client = clients.add(connection, address, set, position, blocked, at);
  const { watcher } = client;
  connection.onMessage((text) => {
    try {
      if (text === null) throw new WatchError("invalid_message", "messages are text, not binary");
      const command = parseWatch(text, watcher.names, budget);
      if (!set.channels.includes("blocks")) {
        const why = "watching needs the blocks channel: it tells which blocks were undone";
        throw new WatchError("needs_blocks_channel", why, command.ref);
      }
      if (watcher.ask(command)) clients.send(client);
      else connection.end("too-many-messages");
    } catch (error) {
      if (error instanceof WatchError) clients.tell(client, "error", error.event);
      else {
        // Its text could quote what the client sent.
        console.error("stream: a message could not be handled");
        connection.destroy();
      }
    }
  });
}

/** What every client is told first: where it stands, and whether it can continue. */
function greeting(
  { log, feed, now }: StreamServerDeps,
  { set, lastEventId }: Start,
  format: Format,
): { frames: Buffer[]; position: number; at: number } {
  const at = now();
  const resume = lastEventId === "" ? null : log.resume(lastEventId, set);
  const resumed = resume !== null && "position" in resume;
  const position = resumed ? resume.position : log.last;
  const id = log.idAt(position, set);
  const hello = JSON.stringify(feed.hello(set.channels, position, resumed, at));
  if (resume === null || resumed)
    return { frames: [format.frame("hello", hello, id)], position, at };
  // The new id comes with the reset, not before it: a client cut between the two then asks with its
  // old id again, instead of continuing without ever having been told.
  const reset: ResetEvent = { reason: resume.reset };
  const frames = [format.frame("hello", hello), format.frame("reset", JSON.stringify(reset), id)];
  return { frames, position, at };
}

/** Read by the container's own check and never routed from outside. Counts only. */
function health(
  { log, feed, clients, now, stopping, late }: StreamServerDeps,
  res: ServerResponse,
): void {
  const lateSec = late();
  const ok =
    !stopping() &&
    feed.readAt !== null &&
    now() - feed.readAt <= HEALTHY_READ_SEC &&
    Math.max(...Object.values(lateSec)) <= HEALTHY_LATE_SEC;
  res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" });
  const counts = { connections: clients.size, eventsKept: log.size, lateSec };
  res.end(JSON.stringify({ ok, ...counts }));
}

/** `refusal` null: our own failure. */
function sendError(res: ServerResponse, asOf: number, refusal: Refusal | null): void {
  const requestId = randomUUID();
  const { status, code, message, headers } =
    refusal ?? new Refusal(500, "internal", "internal error");
  res.writeHead(status, {
    ...COMMON_HEADERS,
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Request-Id": requestId,
    ...headers,
  });
  res.end(JSON.stringify({ error: { code, message }, requestId, asOf }));
}
