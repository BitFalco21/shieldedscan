import { Hono } from "hono";
import type { Pool } from "pg";
import {
  canonicalPqAddress,
  classifyZcashAddress,
  decodeUnifiedAddress,
  type UpgradeNetwork,
} from "@/domain";
import { AdmissionGate } from "../admission-gate";
import { NodeRpcError, type RpcAddressUtxos } from "../node-rpc";
import { pqLockOf, PQ_WITH_SHIELDED_NOTE } from "../pq-address";
import type { V1UnspentOutput, V1UnspentOutputs } from "./dto";
import { ByteBudget, UNSPENT_BURST_BYTES, UNSPENT_BYTES_PER_SECOND } from "./byte-budget";
import { errorBody, routeGroupErrors, setCache } from "./http";
import { refuseOtherNetwork } from "./network-surface";
import { ParamError, rejectUnknown } from "./params";

/**
 * `/v1/addresses/{address}/unspent`: every unspent output of one public address, as of one block.
 *
 * The list comes from the node, whole and from one read of its chain: our index has no way from an
 * output to its spend without walking the address's history. The node has no limit of its own and a
 * read cannot be cancelled once started, so the address's rows in our index are counted first. A row
 * bounds a coin only while that index is level with the node, hence `MAX_BEHIND`.
 *
 * Never paged and never cut: a page of a set that changes with each block would be wrong, and a
 * short list reads as coins that are gone.
 */

export const V1_UNSPENT_PATH = "/v1/addresses/{address}/unspent";

/** The Caddy matcher for this path, kept beside it so a test can hold the two together. */
export const V1_UNSPENT_REGEXP = "^/v1/addresses/[^/]+/unspent$";

/** Payments in and out an address may have, counted together. */
export const UNSPENT_MAX_ENTRIES = 10_000;
/** Blocks our index and the node may differ by; one is normal while a block is being stored. */
const MAX_BEHIND = 2;
const FAILURE_MEMORY_MS = 60_000;
const FAILURES_KEPT = 200;
const RETRY_AFTER_SECONDS = 5;
/** One output as JSON, rounded up. */
const BYTES_PER_OUTPUT = 240;

const TEX = /^(?:tex1|textest1)[a-z0-9]{20,100}$/i;
const HASH = /^[0-9a-f]{64}$/;
const SCRIPT = /^(?:[0-9a-f]{2})+$/;

export interface UnspentNode {
  getTipHeight(): Promise<number>;
  getAddressUtxos(address: string): Promise<RpcAddressUtxos>;
}

/** The newest block the index holds, and the address's rows in it, counted up to `limit`. */
export type UnspentIndex = (
  asked: AskedAddress,
  limit: number,
) => Promise<{ tip: number | null; entries: number }>;

export interface AskedAddress {
  /** As the node writes it, so that its answer can be checked against it. */
  address: string;
  /** The lock of a post-quantum address, which is how the index files it. */
  pqLock: string | null;
}

/**
 * The address to ask the node for, or the 400 that says why not. The node answers an empty list for
 * a TEX address, another network's, and a lock of a scheme it does not know, so none may reach it.
 */
export function askedAddress(text: string, network: UpgradeNetwork): AskedAddress {
  const refuse = (message: string) => new ParamError("invalid_parameter", message, "rejection");
  refuseOtherNetwork(text, network);
  const kind = classifyZcashAddress(text);
  if (kind === "transparent") return { address: text, pqLock: null };
  if (kind === "post-quantum") {
    const pqLock = pqLockOf(text);
    if (pqLock === null) {
      throw refuse(
        "this post-quantum address is for another network, or names a scheme this explorer does not index",
      );
    }
    return { address: canonicalPqAddress(pqLock, network), pqLock };
  }
  // A unified address may hold a transparent receiver, whose coins are public under its own address.
  const own = transparentReceiver(text);
  if (own !== null) {
    throw refuse(
      `the public coins of this address are its transparent receiver's: ask with ${own}. Any shielded receiver's are encrypted on-chain`,
    );
  }
  if (kind !== null) {
    throw refuse("a shielded address has no public coins: they are encrypted on-chain by design");
  }
  if (TEX.test(text)) {
    throw refuse("the coins of a TEX address are its transparent address's: ask with that one");
  }
  throw refuse("address is not a Zcash address");
}

function transparentReceiver(address: string): string | null {
  for (const r of decodeUnifiedAddress(address)?.receivers ?? [])
    if (r.kind === "p2pkh" || r.kind === "p2sh") return r.address;
  return null;
}

/** What the list leaves out: a post-quantum address can hold an Orchard receiver beside its lock. */
function notListed(text: string, asked: AskedAddress): string | null {
  if (asked.pqLock === null) return null;
  const receivers = decodeUnifiedAddress(text)?.receivers ?? [];
  return receivers.some((r) => r.kind === "orchard") ? PQ_WITH_SHIELDED_NOTE : null;
}

/** One statement, so that the tip and the count are of one snapshot. */
export const unspentCountSql = (column: "address" | "pq_lock"): string =>
  `SELECT (SELECT max(height) FROM block) AS tip,
          (SELECT count(*) FROM
            (SELECT 1 FROM tx_transparent_io WHERE ${column} = $1 LIMIT $2) held) AS entries`;

export function unspentIndex(pool: Pool): UnspentIndex {
  return async ({ address, pqLock }, limit) => {
    const { rows } = await pool.query<{ tip: number | null; entries: string }>(
      unspentCountSql(pqLock === null ? "address" : "pq_lock"),
      [pqLock ?? address, limit],
    );
    return { tip: rows[0]?.tip ?? null, entries: Number(rows[0]?.entries) };
  };
}

const isHeight = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/**
 * The node's answer, checked entry by entry: it is money somebody may spend, so anything unexpected
 * fails the whole answer rather than dropping a line.
 */
function checkedOutputs(answer: RpcAddressUtxos, asked: AskedAddress): V1UnspentOutput[] {
  const bad = (what: string) => new Error(`unspent outputs: the node's answer has ${what}`);
  if (!isHeight(answer.height) || !HASH.test(answer.hash)) throw bad("no block");
  if (!Array.isArray(answer.utxos)) throw bad("no list");
  const seen = new Set<string>();
  let newest = 0;
  return answer.utxos.map((u) => {
    if (u.address !== asked.address) throw bad("another address");
    if (!HASH.test(u.txid) || !isHeight(u.outputIndex)) throw bad("a malformed output");
    if (!isHeight(u.satoshis)) throw bad("a malformed value");
    if (!isHeight(u.height) || u.height > answer.height) throw bad("an impossible height");
    if (u.height < newest) throw bad("outputs out of order");
    newest = u.height;
    // A post-quantum output has no script; every other one has.
    if (asked.pqLock === null ? !SCRIPT.test(u.script) : u.script !== "") throw bad("a bad script");
    const outpoint = `${u.txid}:${u.outputIndex}`;
    if (seen.has(outpoint)) throw bad("an output twice");
    seen.add(outpoint);
    return {
      txid: u.txid,
      outputIndex: u.outputIndex,
      valueZat: u.satoshis,
      scriptHex: asked.pqLock === null ? u.script : null,
      blockHeight: u.height,
    };
  });
}

export interface V1UnspentDeps {
  node: UnspentNode | undefined;
  index: UnspentIndex | undefined;
  network: UpgradeNetwork;
  now?: () => number;
  /** Reads at once, the count included. Testnet's coins are free, so its node gets one. */
  gate?: AdmissionGate;
  budget?: ByteBudget;
}

type Read = { outputs: V1UnspentOutputs } | { tooLarge: true } | { retryAfter: number };

/**
 * Whether the node may still be reading for a call that failed: it took too long or answered too
 * much. An error it answered with, a refused connection and an HTTP error mean it is not.
 */
const mayStillRun = (error: unknown): boolean =>
  error instanceof NodeRpcError &&
  error.code === null &&
  !/fetch failed|HTTP \d/.test(error.message);

export function v1UnspentRoutes(deps: V1UnspentDeps): Hono {
  const app = new Hono();
  const { node, index, network } = deps;
  const now = deps.now ?? Date.now;
  const gate = deps.gate ?? new AdmissionGate(network === "mainnet" ? 2 : 1, 8, 3_000);
  const budget = deps.budget ?? new ByteBudget(UNSPENT_BURST_BYTES, UNSPENT_BYTES_PER_SECOND, now);
  const inFlight = new Map<string, Promise<Read>>();
  /** Until when an address is not asked for again, its last read having outlived our wait. */
  const failed = new Map<string, number>();

  app.onError(
    routeGroupErrors(
      "our node could not list this address's coins just now; retry shortly",
      RETRY_AFTER_SECONDS,
    ),
  );

  const listed = async (
    asked: AskedAddress,
    node: UnspentNode,
    index: UnspentIndex,
  ): Promise<Read> => {
    const [held, tip] = await Promise.all([
      index(asked, UNSPENT_MAX_ENTRIES + 1),
      node.getTipHeight(),
    ]);
    // A comparison with a missing number is false, which would pass every check below.
    if (!isHeight(held.entries) || !isHeight(tip)) throw new Error("no count or no tip");
    if (held.entries > UNSPENT_MAX_ENTRIES) return { tooLarge: true };
    if (!isHeight(held.tip) || Math.abs(tip - held.tip) > MAX_BEHIND) {
      throw new Error("the index is not level with the node");
    }
    let answer: RpcAddressUtxos;
    try {
      answer = await node.getAddressUtxos(asked.address);
    } catch (error) {
      if (!mayStillRun(error)) throw error;
      if (failed.size >= FAILURES_KEPT) failed.delete(failed.keys().next().value!);
      failed.set(asked.address, now() + FAILURE_MEMORY_MS);
      return { retryAfter: FAILURE_MEMORY_MS / 1000 };
    }
    const unspent = checkedOutputs(answer, asked);
    // The node can answer from a block about a hundred back while it reorganises.
    if (answer.height < tip - MAX_BEHIND) throw new Error("the node answered for an old block");
    return {
      outputs: {
        address: asked.address,
        pqLock: asked.pqLock,
        block: { height: answer.height, hash: answer.hash },
        count: unspent.length,
        totalZat: unspent.reduce((sum, u) => sum + u.valueZat, 0),
        unspent,
        asOf: Math.floor(now() / 1000),
      },
    };
  };

  /** One read per address however many ask for it, each holding a slot of the gate. */
  const read = (asked: AskedAddress, node: UnspentNode, index: UnspentIndex): Promise<Read> => {
    const running = inFlight.get(asked.address);
    if (running) return running;
    const started = (async (): Promise<Read> => {
      for (const [address, until] of failed) if (until <= now()) failed.delete(address);
      const until = failed.get(asked.address);
      if (until !== undefined) return { retryAfter: Math.ceil((until - now()) / 1000) };
      if ((await gate.acquire()) !== "admitted") return { retryAfter: RETRY_AFTER_SECONDS };
      try {
        return await listed(asked, node, index);
      } finally {
        gate.release();
      }
    })().finally(() => inFlight.delete(asked.address));
    inFlight.set(asked.address, started);
    return started;
  };

  app.get("/v1/addresses/:address/unspent", async (c) => {
    rejectUnknown(c.req.query(), []);
    const text = c.req.param("address").trim();
    const asked = askedAddress(text, network);
    if (!node || !index) {
      return c.json(
        errorBody(c, "upstream_unavailable", "this server has no node or no index to read from"),
        503,
      );
    }
    const result = await read(asked, node, index).catch((error: unknown) => {
      // -5 is the node's "not an address": a checksum that does not hold.
      if (!(error instanceof NodeRpcError && error.code === -5)) throw error;
      throw new ParamError("invalid_parameter", "address is not a Zcash address", "rejection");
    });
    const busy = (seconds: number) => {
      c.header("Retry-After", String(seconds));
      return c.json(
        errorBody(c, "upstream_unavailable", `busy just now; retry in ${seconds} s`),
        503,
      );
    };
    if ("retryAfter" in result) return busy(result.retryAfter);
    if ("tooLarge" in result) {
      setCache(c, "rejection");
      return c.json(
        errorBody(
          c,
          "too_large",
          `this address's history has more than ${UNSPENT_MAX_ENTRIES.toLocaleString("en-US")} entries, payments in and out together, which is more than this endpoint reads; its transactions are still served`,
        ),
        422,
      );
    }
    const overBudget = budget.reserve(result.outputs.count * BYTES_PER_OUTPUT);
    if (overBudget > 0) return busy(overBudget);
    // Somebody may spend from it: no copy outlives the block it was read at.
    setCache(c, "never");
    // Per caller, never in the shared read: two spellings of one lock can need different notes.
    const note = notListed(text, asked);
    return c.json(note === null ? result.outputs : { ...result.outputs, note });
  });

  return app;
}
