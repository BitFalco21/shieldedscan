import { isTestnet } from "@/lib/network";
import { API_BASE_URL, WEBSOCKET_BASE_URL } from "../base-url";
import type { ApiEndpoint, ApiParam } from "../types";

/** Messages as they arrive, one a line. The block is a real one, read on 2026-12-30. */
const EVENTS = `{"event":"watching","data":{"ref":1,"addresses":1,"after":{"height":3732392,"hash":"0000000000a4770546ed9d0b0ec047ca503d2fe0e125b1f79e70fa0ba1a23c24"},"resumed":false}}

{"id":"5f0c1d9a7b3e-bm-43","event":"block","data":{"height":3732393,"hash":"0000000000fd458e22cde3fa8353352b1748976f051720ba44fbf8db81e6eff6","prevHash":"0000000000a4770546ed9d0b0ec047ca503d2fe0e125b1f79e70fa0ba1a23c24","timestamp":1798663130,"txCount":3}}

{"event":"addresses","data":{"block":{"height":3732393,"hash":"0000000000fd458e22cde3fa8353352b1748976f051720ba44fbf8db81e6eff6","timestamp":1798663130},"movements":[{"address":"t1SqwRAAdSig6dE4EBPLonAait219VmkUjP","txid":"404aa18b52b396267720c49a4383ede57a12e867e3a97a759049fec68c4f5386","coinbase":true,"receivedZat":41673468,"sentZat":0}],"unresolvedInputs":0}}

{"event":"pending","data":{"asOf":1798711941,"unread":0,"transactions":[{"txid":"1669e9d4c189d0b5c3e9f9281647c9a59b16f17c8692c3e340647745ed5da2c9","seenAt":1798711937,"leftAt":null,"unresolvedInputs":0,"movements":[{"address":"t1SqwRAAdSig6dE4EBPLonAait219VmkUjP","receivedZat":0,"sentZat":2042562351}]}],"omitted":[]}}

{"event":"error","data":{"ref":2,"code":"invalid_address","message":"entry 1 of the list is not a transparent mainnet address (t1, t3) or a post-quantum one (tu1)"}}

{"event":"closing","data":{"reason":"lifetime","retryMs":3120}}`;

const WATCHED = isTestnet
  ? "t2RnBRiqrN1nW4ecZs1Fj3WWjNdnSs4kiX8"
  : "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP";

const CLIENT = `const API = "${API_BASE_URL}";
const WATCH = ["${WATCHED}"];
let chain = []; // our newest blocks, newest first
let told = 0; // we know what every block up to this height did
const held = new Map(); // block hash -> { height, movements }
const reads = new Set(); // lists being read again: { addresses, upTo }
let pending = null; // what is not mined yet, or null while we do not know
let live = false; // between a "watching" and the end of its connection
let lastId = "";

// Everything above this height left the chain, or is about to be told again.
function backTo(height) {
  told = Math.min(told, height);
  for (const read of reads) read.upTo = Math.min(read.upTo, height);
  for (const [hash, block] of held) if (block.height > height) held.delete(hash);
}

function connect() {
  const url = new URL("${WEBSOCKET_BASE_URL}/v1/stream");
  if (lastId) url.searchParams.set("lastEventId", lastId);
  const socket = new WebSocket(url);
  let wait = 10_000 + Math.random() * 20_000;
  let heardAt = Date.now();
  let over = false;

  const again = () => {
    if (over) return;
    over = true;
    live = false;
    pending = null;
    clearInterval(watchdog);
    socket.close();
    setTimeout(connect, wait);
  };
  // A heartbeat comes every 20 s: a minute of silence is a dead connection.
  const watchdog = setInterval(() => {
    if (Date.now() - heardAt > 60_000) again();
  }, 5_000);
  socket.onclose = again;

  const watch = () => {
    const last = chain.find((block) => block.height <= told);
    const after = last && { height: last.height, hash: last.hash };
    socket.send(JSON.stringify({ watch: WATCH, after, ref: 1 }));
  };

  const on = {
    hello({ blocks }) {
      // Go on from the newest block we were told of that is still in the chain.
      const listed = new Set(blocks.map((block) => block.hash));
      told = chain.find((block) => block.height <= told && listed.has(block.hash))?.height ?? 0;
      chain = blocks;
      watch();
    },
    reset({ blocks }) {
      if (!blocks) return;
      chain = blocks;
      told = 0; // blocks were skipped: a "watching" follows and says where we go on
    },
    reorg({ fromHeight }) {
      chain = chain.filter((block) => block.height < fromHeight);
      backTo(fromHeight - 1);
    },
    block(block) {
      chain = [block, ...chain].slice(0, 101);
    },
    watching({ after, resumed }) {
      backTo(after.height);
      told = after.height;
      live = true;
      pending = null; // the list follows
      // What we were reading when the connection ended may be of another chain: from the start.
      const unread = resumed ? [...reads] : [{ addresses: WATCH, upTo: told }];
      reads.clear();
      for (const { addresses, upTo } of unread) readAgain(addresses, upTo);
    },
    addresses({ block, movements, reread }) {
      told = block.height;
      if (movements === null) return readAgain(reread, block.height);
      if (movements.length > 0) held.set(block.hash, { height: block.height, movements });
      for (const { address, receivedZat, sentZat } of movements) {
        console.log(block.height, address, (receivedZat - sentZat) / 1e8, "ZEC");
      }
    },
    pending({ transactions, omitted }) {
      pending = transactions; // all of it: this replaces the list before
      console.log("pending:", transactions ?? "unknown", "not listed:", omitted);
    },
    error({ code, message }) {
      console.error(code, message);
      if (code === "busy") setTimeout(() => socket.readyState === 1 && watch(), 5_000);
    },
    closing({ retryMs }) {
      wait = retryMs;
    },
  };
  socket.onmessage = (message) => {
    heardAt = Date.now();
    const { id, event, data } = JSON.parse(message.data);
    if (id) lastId = id;
    on[event]?.(data);
  };
}

// Reads addresses whole, up to a block. What later blocks did is told meanwhile, and stays.
async function readAgain(addresses, upTo) {
  const read = { addresses, upTo };
  reads.add(read);
  const rows = [];
  for (const address of addresses) {
    const path = "/v1/addresses/" + address + "/transactions?limit=100";
    let cursor = null;
    do {
      const page = await get(path + (cursor ? "&before=" + cursor : ""));
      if (!live || !reads.has(read)) return; // the next "watching" starts it again
      rows.push(...page.items.map((tx) => ({ ...tx, address })));
      cursor = page.nextCursor;
    } while (cursor);
  }
  reads.delete(read);

  for (const block of held.values()) {
    if (block.height > read.upTo) continue;
    block.movements = block.movements.filter((m) => !addresses.includes(m.address));
  }
  const ours = new Set(chain.map((block) => block.hash));
  const oldest = chain.at(-1)?.height ?? 0;
  for (const { address, txid, blockHeight: height, blockHash: hash } of rows) {
    // Not told yet, or from a block that a reorg on its way to us is about to change.
    if (height > read.upTo || (height >= oldest && !ours.has(hash))) continue;
    const block = held.get(hash) ?? { height, movements: [] };
    block.movements.push({ address, txid }); // its amounts are in /v1/transactions/{txid}
    held.set(hash, block);
  }
}

async function get(path) {
  for (;;) {
    const res = await fetch(API + path, { cache: "no-store" }).catch(() => null);
    const body = res?.ok && (await res.json().catch(() => null)); // null: cut off halfway
    if (body) return body;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
}

connect();`;

/** The same address as the plain stream, asked for with an upgrade. */
export function streamWebSocket(params: ApiParam[]): ApiEndpoint {
  return {
    id: "stream-websocket",
    method: "GET",
    path: "/v1/stream",
    title: "The same over a WebSocket, and watching addresses",
    description:
      "Open the stream as a WebSocket to hear what is pending for up to 100 transparent addresses, and block by block what was mined. Shielded addresses cannot be watched: their payments are encrypted.",
    params,
    exampleResponse: `{
  "ref": 1,
  "addresses": 1,
  "after": {
    "height": 3732392,
    "hash": "0000000000a4770546ed9d0b0ec047ca503d2fe0e125b1f79e70fa0ba1a23c24"
  },
  "resumed": false
}`,
    notes: [
      "**Messages** are JSON objects: `event`, `data`, and `id` where the plain stream has one. Every event above comes here too, with the same data. Ignore events and fields you do not know.",
      '**`watch`** is the one thing you send: `{"watch": ["t1…"], "after": {"height": 1, "hash": "…"}, "ref": 1}`. It replaces the whole list; an empty list stops. `after` is the last block you were told of, and `ref` a number of yours that the answer repeats; both are optional. It takes `t1`, `t3` and post-quantum `tu1` addresses, and needs the `blocks` channel.',
      "**`watching`** answers it: you will be told of every block above `after`. **Drop what you hold above that block**, for it is told again. `resumed` false means that blocks may lie between where you were and `after`: read all your addresses again. It can also come without a `ref`, when we could not go on. An address that is new to your list is told from `after` on: read it once for what came before.",
      "**`addresses`** comes once for every block, after its `block` event, with an empty list when nothing happened: that is how you know that we looked. `receivedZat` includes change; the net is received minus sent. `unresolvedInputs` counts inputs whose owner we do not know, normally 0. Above 200 movements the list is null and `reread` names the addresses to read again, up to this block. While we cannot read what a block did, `addresses` waits; in the heartbeat, `addresses.through` is the newest block we looked through and `tip` the newest there is.",
      "**`pending`** is everything not mined yet that touches your addresses. It comes after each `watching`, unless your list is empty, and again whenever it changes: **replace the list you had**. `leftAt` is set once our node holds a transaction no longer: it was mined in a block you will soon be told of, or it was dropped. `transactions` is null when we cannot say, for `reason`. `unread` counts pending transactions we could not read yet. Above 200 movements the addresses with the most are left out and named in `omitted`. In the heartbeat, `pending.asOf` is the time at which your list still held; `pending` is missing there while a newer list is on its way. The list waits when `addresses` does. Needs the `mempool` channel.",
      "**A pending payment is not a payment yet.** It can be replaced or never mined, so do not add it to a balance. After a `reorg`, what it undid is back in the next `pending`, once you were told of the blocks that follow.",
      "**Reorgs:** when `reorg` comes, drop what you hold from its `fromHeight` on; the blocks that take their place are told like any other. Wait for confirmations before you act on a payment.",
      '**Reading again** goes up to a block: `after`, or the one whose list was null. Page `/v1/addresses/{address}/transactions` with `cache: "no-store"`, and replace what you hold of those addresses up to that block, never what you were told above it. Skip rows above it and, at the heights your chain covers, rows of a block that is not in it. A `reorg` or a `watching` that goes further back meanwhile lowers it; if the connection ends meanwhile, start over after the next `watching`. Amounts are in `/v1/transactions/{txid}`.',
      "**`error`** means that a command was not followed and the old list stays. After `busy`, send it again in a few seconds. **`closing`** comes before we end a connection, with how long to wait. Come back after any other close too, and after a minute of silence.",
      "**Privacy:** we learn which addresses a connection watches. The list is kept in memory for that connection alone and is never logged. Use our onion address if we should not learn who watches.",
    ],
    stream: { example: EVENTS, client: CLIENT, webSocket: true },
  };
}
