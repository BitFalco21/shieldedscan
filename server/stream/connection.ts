import type { ServerResponse } from "node:http";
import { SSE, type Format } from "./format";

/** Why we end a connection; the client is told how long to wait before it comes back. */
export type EndReason = "lifetime" | "restarting" | "replaced" | "too-many-messages";

/** How long a finished connection may take to deliver its last bytes. */
export const CLOSE_GRACE_MS = 5_000;
/**
 * How long clients are asked to wait before coming back: a moment, spread out after a stop, or
 * longer for one that had to make room, or it would push out the next one at once.
 */
const RETRY_MS: Record<EndReason, readonly [number, number]> = {
  lifetime: [2_000, 5_000],
  restarting: [1_000, 15_000],
  replaced: [60_000, 120_000],
  "too-many-messages": [60_000, 120_000],
};

export const between = ([min, max]: readonly [number, number]): number =>
  Math.round(min + Math.random() * (max - min));
export const retryMs = (reason: EndReason): number => between(RETRY_MS[reason]);
export const retryLine = (reason: EndReason): string => `retry: ${retryMs(reason)}\n\n`;

/** One open connection, whichever way it speaks. */
export interface Connection {
  readonly format: Format;
  /** We ended it: nothing more is written. */
  readonly ended: boolean;
  /** False when it holds unsent bytes: nothing more until it drains. */
  write(frames: readonly Buffer[]): boolean;
  onDrain(listener: () => void): void;
  onClose(listener: () => void): void;
  /** Called with every heartbeat, to find out whether anyone is still there. */
  beat(): void;
  /** Says when to come back, then closes. */
  end(reason: EndReason): void;
  destroy(): void;
}

export class SseConnection implements Connection {
  readonly format = SSE;

  constructor(private readonly res: ServerResponse) {
    // A write to a connection that has just gone; `close` follows and does the work.
    res.on("error", () => undefined);
  }

  get ended(): boolean {
    return this.res.writableEnded;
  }

  write(frames: readonly Buffer[]): boolean {
    return this.res.write(frames.length === 1 ? frames[0]! : Buffer.concat(frames));
  }

  onDrain(listener: () => void): void {
    this.res.on("drain", listener);
  }

  onClose(listener: () => void): void {
    this.res.once("close", listener);
  }

  /** Nothing to ask: only a heartbeat that cannot be delivered shows that the client is gone. */
  beat(): void {}

  end(reason: EndReason): void {
    if (this.res.writableEnded) return;
    this.res.end(retryLine(reason));
    setTimeout(() => this.res.destroy(), CLOSE_GRACE_MS).unref();
  }

  destroy(): void {
    this.res.destroy();
  }
}
