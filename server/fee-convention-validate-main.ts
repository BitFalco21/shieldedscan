import {
  TX_LAYOUT_HEIGHTS,
  overwinteredAt,
  transparentResidualBytes,
  zip317FromIndex,
  zip317LogicalActions,
  type IndexedTxShape,
} from "@/domain";
import type { RpcBlock, RpcTransaction } from "@/data/chain/rpc-types";
import { zip317TermsOfRpc } from "@/data/chain/zip317-terms";
import { templateLengthsHold } from "./fee-convention";

/**
 * The fee-convention verification gate against node bytes. Read-only: `getblockchaininfo` and
 * `getblock <height> 2` on NODE_RPC_URL. Samples blocks uniformly by height, plus a quota in every
 * layout era, and for every non-coinbase transaction checks that:
 *  - the node's overwintered flag is what the era says (layouts follow the era, not the version);
 *  - every output the node calls `pubkeyhash` has a 25-byte script and every `scripthash` a 23-byte
 *    one (the index sizes them from the label alone);
 *  - the index residual equals the node's transparent bytes;
 *  - `zip317FromIndex` equals the node's action count where it says exact, and contains it where it
 *    gives a range.
 * Results are grouped by version AND era. Any miss exits 1 and blocks publishing.
 *
 *   NODE_RPC_URL=http://127.0.0.1:8232 node dist/fee-convention-validate.mjs [blocks] [perEra]
 */

const url = process.env.NODE_RPC_URL;
if (!url) {
  console.error("NODE_RPC_URL is required");
  process.exit(2);
}
const BLOCKS = Number(process.argv[2] ?? 300);
const PER_ERA = Number(process.argv[3] ?? 40);

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url!, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: unknown };
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result as T;
}

interface Upgrade {
  name: string;
  activationHeight: number;
}

function eraOf(height: number, upgrades: readonly Upgrade[]): string {
  let era = "Sprout";
  for (const u of upgrades) if (height >= u.activationHeight) era = u.name;
  return era;
}

function shapeOf(tx: RpcTransaction & { overwintered?: boolean }, height: number): IndexedTxShape {
  const types = tx.vout.map((o) => o.scriptPubKey.type);
  const p2pkh = types.filter((t) => t === "pubkeyhash").length;
  const p2sh = types.filter((t) => t === "scripthash").length;
  return {
    version: tx.version,
    overwintered: overwinteredAt("mainnet", height),
    sizeBytes: tx.size,
    transparentInputs: tx.vin.length,
    outputsP2pkh: p2pkh,
    outputsP2sh: p2sh,
    outputsOther: types.length - p2pkh - p2sh,
    sproutJoinSplits: tx.vjoinsplit?.length ?? 0,
    saplingSpends: tx.vShieldedSpend?.length ?? 0,
    saplingOutputs: tx.vShieldedOutput?.length ?? 0,
    orchardActions: tx.orchard?.actions?.length ?? 0,
    ironwoodActions: tx.ironwood?.actions?.length ?? 0,
  };
}

interface Tally {
  txs: number;
  exact: number;
  range: number;
  failures: string[];
}

async function main(): Promise<void> {
  const info = await rpc<{
    blocks: number;
    upgrades?: Record<string, { name: string; activationheight: number }>;
  }>("getblockchaininfo", []);
  const tip = info.blocks;
  const upgrades: Upgrade[] = Object.values(info.upgrades ?? {})
    .map((u) => ({ name: u.name, activationHeight: u.activationheight }))
    .sort((a, b) => a.activationHeight - b.activationHeight);
  if (
    upgrades.find((u) => u.name === "Overwinter")?.activationHeight !==
    TX_LAYOUT_HEIGHTS.mainnet.overwinter
  ) {
    throw new Error("the node's Overwinter height differs from TX_LAYOUT_HEIGHTS.mainnet");
  }

  const heights = new Set<number>();
  for (let i = 0; i < BLOCKS; i += 1) heights.add(1 + Math.floor(Math.random() * tip));
  const edges = [1, ...upgrades.map((u) => u.activationHeight), tip + 1];
  for (let e = 0; e < edges.length - 1; e += 1) {
    const lo = edges[e]!;
    const hi = Math.min(edges[e + 1]!, tip + 1);
    for (let i = 0; i < PER_ERA && hi > lo; i += 1)
      heights.add(lo + Math.floor(Math.random() * (hi - lo)));
  }

  const tallies = new Map<string, Tally>();
  for (const h of [...heights].sort((a, b) => a - b)) {
    const block = await rpc<RpcBlock>("getblock", [String(h), 2]);
    for (const raw of block.tx) {
      const tx = raw as RpcTransaction & { overwintered?: boolean };
      if (tx.vin.some((v) => v.coinbase !== undefined)) continue;
      const key = `v${tx.version} · ${eraOf(h, upgrades)}`;
      const t = tallies.get(key) ?? { txs: 0, exact: 0, range: 0, failures: [] };
      tallies.set(key, t);
      t.txs += 1;
      const fail = (why: string) => t.failures.push(`${tx.txid} @${h}: ${why}`);
      if (tx.overwintered !== undefined && tx.overwintered !== overwinteredAt("mainnet", h)) {
        fail(`overwintered=${tx.overwintered} outside its era`);
      }
      if (!templateLengthsHold(tx)) fail("a pubkeyhash/scripthash output off its template length");
      const truth = zip317TermsOfRpc(tx);
      if (truth === null) {
        fail("the node's body carried no script bytes");
        continue;
      }
      const shape = shapeOf(tx, h);
      const residual = transparentResidualBytes(shape);
      if (residual !== truth.transparentInputBytes + truth.transparentOutputBytes) {
        fail(
          `residual ${residual} against ${truth.transparentInputBytes + truth.transparentOutputBytes}`,
        );
        continue;
      }
      const actions = zip317LogicalActions(truth);
      const derived = zip317FromIndex(shape);
      if (derived.kind === "exact") {
        t.exact += 1;
        if (derived.logicalActions !== actions)
          fail(`actions ${derived.logicalActions} against ${actions}`);
      } else if (derived.kind === "range") {
        t.range += 1;
        if (actions < derived.minActions || actions > derived.maxActions) {
          fail(`range ${derived.minActions}–${derived.maxActions} misses ${actions}`);
        }
      } else {
        fail(`unmeasured: ${derived.reason}`);
      }
    }
  }

  let failures = 0;
  for (const [key, t] of [...tallies.entries()].sort()) {
    console.log(
      `${key.padEnd(24)} txs ${t.txs}  exact ${t.exact}  range ${t.range}  failures ${t.failures.length}`,
    );
    for (const f of t.failures.slice(0, 5)) console.log(`    ${f}`);
    failures += t.failures.length;
  }
  console.log(`${heights.size} blocks, ${failures} failure(s)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(2);
});
