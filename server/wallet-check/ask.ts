import type { BlockShape } from "./block-shape";
import { readCompactBlock } from "./compact-block";
import { callServer, NoAnswer, type CallOptions, type ServerAddress } from "./grpc-stream";
import { AnswerBudget, readFrames, readMessage, Unreadable, type Schema } from "./strict-protobuf";

/** What we ask a wallet server: who it is, and the same blocks a wallet asks for. */
const SMALL_ANSWER_BYTES = 16 * 1024;
const MAX_TEXT = 60;

/** `LightdInfo` in `service.proto`; only 1, 2, 4 and 7 are used. */
const bytes = { kind: "bytes" } as const;
const number = { kind: "number" } as const;
const INFO: Schema = { 1: bytes, 2: bytes, 4: bytes, 7: number };

export interface ServerInfo {
  software: string;
  version: string;
  chain: string;
  /** The newest block it says it has. */
  tip: number;
  firstByteMs: number;
}

/** A stranger's text, shown on a page: what names and versions are made of, and short. */
const clean = (text: Buffer | null): string =>
  (text ?? Buffer.alloc(0))
    .subarray(0, 4 * MAX_TEXT)
    .toString("latin1")
    .replace(/[^A-Za-z0-9 ._+/-]/g, "")
    .trim()
    .slice(0, MAX_TEXT);

/** An answer we cannot read is no answer: it says nothing about the blocks. */
function reading<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof Unreadable) throw new NoAnswer("unreadable");
    throw error;
  }
}

export async function askInfo(server: ServerAddress, options: CallOptions): Promise<ServerInfo> {
  const { body, firstByteMs } = await callServer(server, "GetLightdInfo", Buffer.alloc(0), {
    ...options,
    maxBytes: SMALL_ANSWER_BYTES,
  });
  return reading(() => {
    const frames = readFrames(body);
    if (frames.length !== 1) throw new Unreadable("not one message");
    // Most of its fields are of no use here, and the small answer bounds them.
    const info = readMessage(frames[0]!, INFO, new AnswerBudget(Infinity));
    const tip = info.number(7);
    // Without its height nothing could be asked, and it would pass for a server that is only behind.
    if (tip === null || tip === 0) throw new Unreadable("no height");
    return {
      version: clean(info.bytes(1)),
      software: clean(info.bytes(2)),
      chain: clean(info.bytes(4)),
      tip,
      firstByteMs,
    };
  });
}

function varint(n: number): Buffer {
  const out: number[] = [];
  let rest = n;
  do {
    const low = rest % 128;
    rest = Math.floor(rest / 128);
    out.push(rest > 0 ? low + 128 : low);
  } while (rest > 0);
  return Buffer.from(out);
}

/** `BlockRange { start = 1, end = 2 }`, each a `BlockID { height = 1 }`. */
export function blockRange(from: number, to: number): Buffer {
  const blockId = (field: number, height: number): Buffer => {
    const id = Buffer.concat([Buffer.from([0x08]), varint(height)]);
    return Buffer.concat([Buffer.from([field * 8 + 2, id.length]), id]);
  };
  return Buffer.concat([blockId(1, from), blockId(2, to)]);
}

export interface BlocksAnswer {
  blocks: BlockShape[];
  /** Fields we do not know, as `transaction.10`. */
  unknownFields: string[];
}

export async function askBlocks(
  server: ServerAddress,
  from: number,
  to: number,
  options: CallOptions,
): Promise<BlocksAnswer> {
  const { body } = await callServer(server, "GetBlockRange", blockRange(from, to), options);
  return reading(() => {
    const budget = new AnswerBudget();
    const blocks = readFrames(body).map((frame) => readCompactBlock(frame, budget));
    return { blocks, unknownFields: [...budget.unknown].sort() };
  });
}
