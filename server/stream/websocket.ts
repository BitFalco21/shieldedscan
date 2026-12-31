import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import { V1_STREAM_LIMITS } from "../v1/descriptor";
import { CLOSE_GRACE_MS, retryMs, type Connection, type EndReason } from "./connection";
import { WEBSOCKET } from "./format";

/** A full list of addresses fits several times; a larger message closes the connection. */
const MAX_MESSAGE_BYTES = 32 * 1024;
/**
 * The size does not bound what an unfinished message costs us: each piece of it is held as an object of
 * its own, a hundred times the byte it may carry. No client splits a message this small.
 */
const MAX_FRAGMENTS = 16;
const MAX_BUFFERED_CHUNKS = 256;
/**
 * Beats in a row without any sign of life that end a connection, which is well over a minute: a ping
 * waits behind whatever a slow line has yet to take.
 */
const MAX_SILENT_BEATS = 4;
/** RFC 6455: "going away", and "policy violation" for one that sent too much. */
const CLOSE_CODES: Partial<Record<EndReason, number>> = { "too-many-messages": 1008 };
const GOING_AWAY = 1001;

/** No compression: it would hold a buffer per connection, and the messages are small. */
const upgrader = new WebSocketServer({
  noServer: true,
  clientTracking: false,
  perMessageDeflate: false,
  maxPayload: MAX_MESSAGE_BYTES,
  maxFragments: MAX_FRAGMENTS,
  maxBufferedChunks: MAX_BUFFERED_CHUNKS,
});

/** Answers the handshake; a request that is no proper one is refused by the library. */
export function acceptWebSocket(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  accepted: (connection: WebSocketConnection) => void,
): void {
  upgrader.handleUpgrade(req, socket, head, (ws) => accepted(new WebSocketConnection(ws, socket)));
}

export class WebSocketConnection implements Connection {
  readonly format = WEBSOCKET;
  #silentBeats = 0;
  #received = 0;
  #windowStart = 0;
  #ended = false;

  constructor(
    private readonly ws: WebSocket,
    private readonly socket: Duplex,
  ) {
    // Without a listener one oversized message would end the whole process; `close` follows.
    ws.on("error", () => undefined);
    // One that answers no ping of ours is a message like any other.
    ws.on("pong", () => (this.#silentBeats === 0 ? this.#count() : this.#alive()));
    ws.on("ping", () => this.#count());
    socket.on("drain", () => this.#alive());
  }

  get ended(): boolean {
    return this.#ended || this.ws.readyState !== this.ws.OPEN;
  }

  write(frames: readonly Buffer[]): boolean {
    // One write to the network for all of them, not two for each.
    this.socket.cork();
    for (const frame of frames) this.ws.send(frame, { binary: false });
    this.socket.uncork();
    return !this.socket.writableNeedDrain;
  }

  onDrain(listener: () => void): void {
    this.socket.on("drain", listener);
  }

  onClose(listener: () => void): void {
    this.ws.once("close", listener);
  }

  /** Text only: a binary message arrives as null. */
  onMessage(listener: (text: string | null) => void): void {
    this.ws.on("message", (data: RawData, isBinary: boolean) => {
      this.#count();
      // One buffer, the library's default for a whole message.
      if (!this.ended) listener(isBinary ? null : (data as Buffer).toString("utf8"));
    });
  }

  beat(): void {
    this.#silentBeats += 1;
    if (this.#silentBeats > MAX_SILENT_BEATS) this.destroy();
    else if (!this.ended) this.ws.ping();
  }

  end(reason: EndReason): void {
    if (this.ended) return;
    const closing = JSON.stringify({ reason, retryMs: retryMs(reason) });
    this.write([this.format.frame("closing", closing)]);
    this.#ended = true;
    this.ws.close(CLOSE_CODES[reason] ?? GOING_AWAY);
    setTimeout(() => this.ws.terminate(), CLOSE_GRACE_MS).unref();
  }

  destroy(): void {
    this.ws.terminate();
  }

  #alive(): void {
    this.#silentBeats = 0;
  }

  /** Messages and pings together: both cost us an answer. */
  #count(): void {
    this.#alive();
    const { messages, windowSeconds } = V1_STREAM_LIMITS.watching;
    if (Date.now() - this.#windowStart >= windowSeconds * 1_000) {
      this.#windowStart = Date.now();
      this.#received = 0;
    }
    this.#received += 1;
    if (this.#received > messages) this.end("too-many-messages");
  }
}
