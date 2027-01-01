import { lookup } from "node:dns";

import { HttpNodeRpc } from "../node-rpc";
import { checkServer } from "./check-server";
import { readTruth } from "./node-truth";
import { MAX_BLOCKS, SETTLED_DEPTH } from "./run";

/**
 * The same check for anybody, against a node of their own and without a database:
 *
 *   npm run check:wallet-server -- zec.rocks:443 http://127.0.0.1:8232 [from] [to]
 */
const [server, nodeUrl, fromArg, toArg] = process.argv.slice(2);
const [host, port] = (server ?? "").split(":");
if (!host || !nodeUrl) {
  console.error("usage: npm run check:wallet-server -- <host:port> <node url> [from] [to]");
  process.exit(2);
}

const DEFAULT_BLOCKS = 100;
const node = new HttpNodeRpc(nodeUrl, { timeoutMs: 60_000 });
const to = toArg === undefined ? (await node.getTipHeight()) - SETTLED_DEPTH : Number(toArg);
const from = fromArg === undefined ? to - DEFAULT_BLOCKS + 1 : Number(fromArg);
if (
  !Number.isInteger(from) ||
  !Number.isInteger(to) ||
  from < 1 ||
  to < from ||
  to - from >= MAX_BLOCKS
) {
  console.error(`from and to must be heights, at most ${MAX_BLOCKS} blocks apart`);
  process.exit(2);
}

const truth = await readTruth(node, from, to);
console.log(`your node: blocks ${from} to ${to}, the last is ${truth.at(-1)!.hash}`);
// Your own server may well be on your own network, which the hourly check refuses.
const { info, attempt } = await checkServer({ host, port: Number(port ?? 443) }, truth, {
  lookup,
});
if (info !== null) console.log(`${host}: ${info.software} ${info.version}, at block ${info.tip}`);
if (attempt.kind === "no_answer") {
  console.log(`no answer: ${attempt.reason}`);
  process.exit(1);
}
const { range, shieldedTxs, faults } = attempt.comparison;
if (range === null) console.log("it has none of these blocks yet: nothing was compared");
else
  console.log(
    `compared blocks ${range.from} to ${range.to} with ${shieldedTxs} shielded transactions: ${faults.length} faults`,
  );
if (attempt.behind) console.log(`it is behind: its newest block is ${info?.tip}`);
for (const fault of faults) console.log(JSON.stringify(fault));
process.exit(faults.length > 0 || attempt.behind ? 1 : 0);
