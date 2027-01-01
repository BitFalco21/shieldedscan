import { askBlocks, askInfo, type ServerInfo } from "./ask";
import { PARTS, type BlockShape } from "./block-shape";
import { compareBlocks } from "./compare";
import { NoAnswer, type CallOptions, type ServerAddress } from "./grpc-stream";
import type { Attempt } from "./judge";

/** One time of asking one server: who it is, how fast it answers, and the blocks it says it has. */
export const INFO_TIMEOUT_MS = 10_000;
const BLOCKS_TIMEOUT_MS = 40_000;
const MAX_ANSWER_BYTES = 4 * 1024 * 1024;
/** What one request may be expected to return, well under the cap: a full block must not look like a fault. */
const MAX_EXPECTED_BYTES = 1024 * 1024;
/** Upper sizes on the wire, for the estimate alone. */
const BLOCK_BYTES = 200;
const TX_BYTES = 60;
const ENTRY_BYTES = 170;
/** The middle of this many first answers, each on a new connection as a wallet opens one. */
const TIMED_CALLS = 5;

export interface ServerAnswer {
  /** Null when it did not say. */
  info: Omit<ServerInfo, "firstByteMs"> | null;
  firstByteMs: number | null;
  attempt: Attempt;
  unknownFields: string[];
}

const expectedBytes = (block: BlockShape): number =>
  BLOCK_BYTES +
  block.txs.reduce(
    (n, tx) => n + TX_BYTES + ENTRY_BYTES * PARTS.reduce((m, part) => m + tx[part].length, 0),
    0,
  );

/** The range in pieces of a size that any server can send within the limits. */
export function pieces(blocks: readonly BlockShape[]): BlockShape[][] {
  const out: BlockShape[][] = [];
  let bytes = Infinity;
  for (const block of blocks) {
    const size = expectedBytes(block);
    if (bytes + size > MAX_EXPECTED_BYTES) {
      out.push([]);
      bytes = 0;
    }
    out.at(-1)!.push(block);
    bytes += size;
  }
  return out;
}

const middle = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

type Overrides = Partial<CallOptions> & {
  /** Measure the answer time too: once a run is enough, and spares the server five connections. */
  timed?: boolean;
};

/** Asks for `truth`'s blocks as far as the server says it goes, and holds them against it. */
export async function checkServer(
  server: ServerAddress,
  truth: readonly BlockShape[],
  { timed = false, ...overrides }: Overrides = {},
): Promise<ServerAnswer> {
  const small = { timeoutMs: INFO_TIMEOUT_MS, maxBytes: 0, ...overrides };
  const large = { timeoutMs: BLOCKS_TIMEOUT_MS, maxBytes: MAX_ANSWER_BYTES, ...overrides };
  let info: ServerAnswer["info"] = null;
  let firstByteMs: number | null = null;
  try {
    const { firstByteMs: first, ...said } = await askInfo(server, small);
    info = said;
    const times = [first];
    if (timed) {
      while (times.length < TIMED_CALLS) times.push((await askInfo(server, small)).firstByteMs);
      firstByteMs = middle(times);
    }
    const asked = truth.filter((block) => block.height <= said.tip);
    const received: BlockShape[] = [];
    const unknown = new Set<string>();
    for (const piece of pieces(asked)) {
      const answer = await askBlocks(server, piece[0]!.height, piece.at(-1)!.height, large);
      received.push(...answer.blocks);
      for (const field of answer.unknownFields) unknown.add(field);
    }
    const comparison = compareBlocks(asked, received);
    const behind = asked.length < truth.length;
    return {
      info,
      firstByteMs,
      attempt: { kind: "answer", comparison, behind },
      unknownFields: [...unknown].sort(),
    };
  } catch (error) {
    if (!(error instanceof NoAnswer)) throw error;
    return {
      info,
      firstByteMs,
      attempt: { kind: "no_answer", reason: error.reason },
      unknownFields: [],
    };
  }
}
