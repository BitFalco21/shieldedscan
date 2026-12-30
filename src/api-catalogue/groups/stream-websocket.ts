import { WEBSOCKET_BASE_URL } from "../base-url";
import type { ApiEndpoint, ApiParam } from "../types";

/** Messages as they arrive, one a line. The block is a real one, read on 2026-12-30. */
const EVENTS = `{"event":"watching","data":{"ref":1,"addresses":1,"after":{"height":3732392,"hash":"0000000000a4770546ed9d0b0ec047ca503d2fe0e125b1f79e70fa0ba1a23c24"},"resumed":false}}

{"id":"5f0c1d9a7b3e-bm-43","event":"block","data":{"height":3732393,"hash":"0000000000fd458e22cde3fa8353352b1748976f051720ba44fbf8db81e6eff6","prevHash":"0000000000a4770546ed9d0b0ec047ca503d2fe0e125b1f79e70fa0ba1a23c24","timestamp":1798663130,"txCount":3}}

{"event":"addresses","data":{"block":{"height":3732393,"hash":"0000000000fd458e22cde3fa8353352b1748976f051720ba44fbf8db81e6eff6","timestamp":1798663130},"movements":[{"address":"t1SqwRAAdSig6dE4EBPLonAait219VmkUjP","txid":"404aa18b52b396267720c49a4383ede57a12e867e3a97a759049fec68c4f5386","coinbase":true,"receivedZat":41673468,"sentZat":0}],"unresolvedInputs":0}}

{"event":"error","data":{"ref":2,"code":"invalid_address","message":"entry 1 of the list is not a transparent mainnet address (t1, t3) or a post-quantum one (tu1)"}}

{"event":"closing","data":{"reason":"lifetime","retryMs":3120}}`;

const CLIENT = `const WATCH = ["t1SqwRAAdSig6dE4EBPLonAait219VmkUjP"];
let chain = []; // our newest blocks, newest first
let told = 0; // we know what every block up to this height did
const held = new Map(); // block hash -> { height, movements }
let lastId = "";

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
    clearInterval(watchdog);
    socket.close();
    setTimeout(connect, wait);
  };
  // A heartbeat comes every 20 s: a minute of silence is a dead connection.
  const watchdog = setInterval(() => {
    if (Date.now() - heardAt > 60_000) again();
  }, 5_000);
  socket.onclose = again;

  const on = {
    hello({ blocks }) {
      // Go on from the newest block we know that is still in the chain.
      const known = new Set(blocks.map((block) => block.hash));
      const after = chain.find((block) => block.height <= told && known.has(block.hash));
      chain = blocks;
      told = after ? after.height : 0;
      const from = after && { height: after.height, hash: after.hash };
      socket.send(JSON.stringify({ watch: WATCH, after: from, ref: 1 }));
    },
    reset({ blocks }) {
      if (!blocks) return;
      chain = blocks;
      told = 0; // blocks were skipped: a "watching" follows and says where we go on
    },
    reorg({ fromHeight, removed }) {
      removed.forEach((block) => held.delete(block.hash));
      chain = chain.filter((block) => block.height < fromHeight);
      told = Math.min(told, fromHeight - 1);
    },
    block(block) {
      chain = [block, ...chain].slice(0, 101);
    },
    watching({ after, resumed }) {
      // We will be told again of everything above this block.
      for (const [hash, { height }] of held) if (height > after.height) held.delete(hash);
      told = after.height;
      if (!resumed) readAgain(WATCH);
    },
    addresses({ block, movements, reread }) {
      told = block.height;
      if (movements === null) return readAgain(reread);
      if (movements.length === 0) return;
      held.set(block.hash, { height: block.height, movements });
      for (const { address, receivedZat, sentZat } of movements) {
        console.log(block.height, address, (receivedZat - sentZat) / 1e8, "ZEC");
      }
    },
    error({ code, message }) {
      console.error(code, message);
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

// Page /v1/addresses/{address}/transactions with cache: "no-store", replace what you hold with it,
// and take the amounts from /v1/transactions/{txid}.
function readAgain(addresses) {
  console.warn("read again:", addresses);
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
      "Open the stream as a WebSocket to hear, block by block, what happened to up to 100 transparent addresses. Shielded addresses cannot be watched: their payments are encrypted.",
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
      "**`watching`** answers it: you will be told of every block above `after`. **Drop what you hold above that block**, for it is told again. `resumed` false means that blocks may lie between where you were and `after`: read those addresses again. It can also come without a `ref`, when we could not go on.",
      "**`addresses`** comes once for every block, after its `block` event, with an empty list when nothing happened: that is how you know that we looked. `receivedZat` includes change; the net is received minus sent. `unresolvedInputs` counts inputs whose owner we do not know, normally 0. Above 200 movements the list is null and `reread` names the addresses to read again.",
      "**Reorgs:** `reorg` names the blocks that left the chain. Drop what you hold from them; the blocks that replace them are told like any other. Wait for confirmations before you act on a payment.",
      '**Reading again:** page `/v1/addresses/{address}/transactions` with `cache: "no-store"`, after `watching` has come, and replace what you hold with it. Skip rows above `after`, and rows of a block that is not in your chain. Amounts are in `/v1/transactions/{txid}`.',
      "**Only mined transactions are told.** A payment that is still pending is not. While we cannot read what a block did, `addresses` waits; in the heartbeat, `addresses.through` is the newest block we looked through and `tip` the newest there is.",
      "**`error`** means that a command was not followed and the old list stays. **`closing`** comes before we end a connection, with how long to wait. Come back after any other close too, and after a minute of silence.",
      "**Privacy:** we learn which addresses a connection watches. The list is kept in memory for that connection alone and is never logged. Use our onion address if we should not learn who watches.",
    ],
    stream: { example: EVENTS, client: CLIENT, webSocket: true },
  };
}
