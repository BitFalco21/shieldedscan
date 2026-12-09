#!/usr/bin/env node
/**
 * Capture the facts `src/domain/__fixtures__/tx-layout.json` holds: for each transaction, its
 * version, era, serialised size, bundle counts, and the byte length of every transparent script,
 * read from the node's own verbose `getrawtransaction`.
 *
 * Read-only: one `getrawtransaction` per txid against NODE_RPC_URL. With txids as arguments it
 * adds them; with none it re-captures every txid already in the file, so a refresh is the same
 * read again.
 *
 *   NODE_RPC_URL=http://127.0.0.1:8232 node scripts/capture-tx-layout-fixtures.mjs [txid …]
 *
 * Script lengths are stored as histograms (length → count): ZIP 317 sums them, so their order is
 * irrelevant, and the widest transaction (13,538 inputs) stays a few lines.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const OUT = new URL("../src/domain/__fixtures__/tx-layout.json", import.meta.url);
const url = process.env.NODE_RPC_URL;
if (!url) {
  console.error("NODE_RPC_URL is required");
  process.exit(2);
}

async function rpc(method, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

const hexBytes = (hex) => {
  if (typeof hex !== "string" || hex.length % 2 !== 0) throw new Error(`bad hex ${hex}`);
  return hex.length / 2;
};

function histogram(lengths) {
  const h = {};
  for (const n of lengths) h[n] = (h[n] ?? 0) + 1;
  return h;
}

const existing = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { transactions: [] };
const wanted = process.argv.slice(2);
const txids = [...new Set([...existing.transactions.map((t) => t.txid), ...wanted])];

const transactions = [];
for (const txid of txids) {
  const t = await rpc("getrawtransaction", [txid, 1]);
  if (t.vin.some((v) => v.coinbase !== undefined)) throw new Error(`${txid} is a coinbase`);
  const outputs = {};
  for (const o of t.vout) {
    const type = o.scriptPubKey.type ?? "nonstandard";
    (outputs[type] ??= []).push(hexBytes(o.scriptPubKey.hex));
  }
  transactions.push({
    txid,
    height: t.height,
    version: t.version,
    overwintered: t.overwintered === true,
    size: t.size,
    inputScriptSigBytes: histogram(t.vin.map((v) => hexBytes(v.scriptSig.hex))),
    outputScriptBytes: Object.fromEntries(
      Object.entries(outputs).map(([type, lens]) => [type, histogram(lens)]),
    ),
    sproutJoinSplits: t.vjoinsplit?.length ?? 0,
    saplingSpends: t.vShieldedSpend?.length ?? 0,
    saplingOutputs: t.vShieldedOutput?.length ?? 0,
    orchardActions: t.orchard?.actions?.length ?? 0,
    ironwoodActions: t.ironwood?.actions?.length ?? 0,
  });
  process.stderr.write(".");
}
transactions.sort((a, b) => a.height - b.height || a.txid.localeCompare(b.txid));
writeFileSync(
  OUT,
  `${JSON.stringify({ capturedOn: new Date().toISOString().slice(0, 10), transactions }, null, 1)}\n`,
);
console.error(`\nwrote ${transactions.length} transactions`);
