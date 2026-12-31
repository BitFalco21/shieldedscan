import { API_BASE_URL } from "../base-url";
import type { ApiGroup, ApiParam } from "../types";
import { streamWebSocket } from "./stream-websocket";

/** The events after `hello`, as they arrive. Blocks and transaction are real ones, read on 2026-12-30. */
const EVENTS = `id: 5f0c1d9a7b3e-bm-41
event: transaction
data: {"txid":"ee8159934872ea08876317c851da8fba8f7bef694c97972f3b2bd4d8d964c99e","seenAt":1798647473,"sizeBytes":647,"feeZat":20000,"feeRateZatPerByte":30.9119,"kind":"transparent"}

id: 5f0c1d9a7b3e-bm-42
event: block
data: {"height":3731780,"hash":"0000000000b9aa96c899189c0566c6f2f2bb3352c4bb8293a3654c30af77aec6","prevHash":"0000000000349789328fad2ad58301541e6d014edd25c3c16ee0c7f3fe49cc7b","timestamp":1798647464,"txCount":4}

id: 5f0c1d9a7b3e-bm-42
event: heartbeat
data: {"channels":{"blocks":{"readAt":1798647490,"vouched":true,"gaps":[]},"mempool":{"readAt":1798647490,"vouched":true,"gaps":[]}},"tip":{"height":3731780,"hash":"0000000000b9aa96c899189c0566c6f2f2bb3352c4bb8293a3654c30af77aec6"},"asOf":1798647490}

id: 5f0c1d9a7b3e-bm-43
event: reorg
data: {"fromHeight":3731780,"removed":[{"height":3731780,"hash":"0000000000b9aa96c899189c0566c6f2f2bb3352c4bb8293a3654c30af77aec6"}]}

id: 5f0c1d9a7b3e-bm-44
event: gap
data: {"channel":"mempool","reason":"not-watching","from":1798647502,"to":null,"reread":"/v1/mempool/transactions"}

id: 5f0c1d9a7b3e-bm-45
event: gap
data: {"channel":"mempool","reason":"not-watching","from":1798647502,"to":1798647531,"reread":"/v1/mempool/transactions"}

id: 9e27ab60c4f1-bm-3
event: reset
data: {"reason":"id-not-kept"}

id: 9e27ab60c4f1-bmts-8
event: mined
data: {"block":{"height":3732393,"hash":"0000000000fd458e22cde3fa8353352b1748976f051720ba44fbf8db81e6eff6","timestamp":1798663130},"transactions":[{"txid":"1e849a108c3513fbf79b6edcbba276ae5cb5da81b4d05a1d45ca577c82713ba2","blockHeight":3732393,"blockHash":"0000000000fd458e22cde3fa8353352b1748976f051720ba44fbf8db81e6eff6","timestamp":1798663130,"sizeBytes":9166,"kind":"shielded","direction":"shielded","pools":["ironwood"],"feeZat":2000},{"txid":"404aa18b52b396267720c49a4383ede57a12e867e3a97a759049fec68c4f5386","blockHeight":3732393,"blockHash":"0000000000fd458e22cde3fa8353352b1748976f051720ba44fbf8db81e6eff6","timestamp":1798663130,"sizeBytes":169,"kind":"coinbase","direction":null,"pools":[],"feeZat":null,"unknowns":{"feeZat":"nonexistent"}},{"txid":"848188a6549b61767528b7c04dcc1b41ddd83adea3c854a1dae1b5b7ff5bceb9","blockHeight":3732393,"blockHash":"0000000000fd458e22cde3fa8353352b1748976f051720ba44fbf8db81e6eff6","timestamp":1798663130,"sizeBytes":6338,"kind":"mixed","direction":"shielding","pools":["ironwood"],"feeZat":15000}]}

id: 9e27ab60c4f1-bmts-9
event: swap
data: {"id":"near-intents-fBhQxAEG…","protocol":"near-intents","direction":"in","status":"completed","timestamp":1753738210,"zecAmountZat":390000000,"legs":{"zcash":{"chain":"ZEC","asset":"ZEC","amount":3.9,"usdAtSwap":194.11,"txHash":null,"address":"u1a4w9rqrv2knrp…","addressKind":"unified"},"counterpart":{"chain":"ETH","asset":"ETH","amount":0.15,"usdAtSwap":193.54,"txHash":"0x843de978…","address":"0x8f21C3a1…"}},"counterpartIsSynthetic":false,"venueRecordKey":"0x9D535aC8be0a9D04F95f338a99f78F26f9f63287","unknowns":{"legs.zcash.txHash":"unmeasured"},"revised":false}`;

const CLIENT = `const API = "${API_BASE_URL}";
let chain = []; // our newest blocks, newest first
const pending = new Set();
let lastId = "";

function connect() {
  const url = new URL(API + "/v1/stream");
  if (lastId) url.searchParams.set("lastEventId", lastId);
  const source = new EventSource(url);
  let heardAt = Date.now();

  const again = (wait) => {
    clearInterval(watchdog);
    source.close();
    setTimeout(connect, wait);
  };
  // A heartbeat comes every 20 s: a minute of silence is a dead connection.
  const watchdog = setInterval(() => {
    if (Date.now() - heardAt > 60_000) again(0);
  }, 5_000);
  // The browser comes back by itself, except after an answer that is not a 200.
  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) again(10_000 + Math.random() * 20_000);
  };

  const on = (type, handle) =>
    source.addEventListener(type, (event) => {
      heardAt = Date.now();
      if (event.lastEventId) lastId = event.lastEventId;
      handle(JSON.parse(event.data));
    });

  on("hello", (hello) => {
    if (hello.resumed) return; // what we missed follows
    chain = hello.blocks;
    readPending(hello.asOf);
  });
  on("reset", (reset) => {
    if (reset.blocks) chain = reset.blocks; // otherwise a hello has just said it all
  });
  on("reorg", ({ fromHeight, removed }) => {
    chain = chain.filter((block) => block.height < fromHeight);
    console.log("undone:", removed);
  });
  on("block", (block) => {
    if (chain[0]?.hash !== block.prevHash) {
      // Not on top of ours: start again from the chain the next hello carries.
      lastId = "";
      return again(1_000);
    }
    chain = [block, ...chain].slice(0, 100);
    console.log("block", block.height);
  });
  on("transaction", (tx) => pending.add(tx.txid));
  on("gap", (gap) => {
    console.warn(gap.channel, gap.reason, gap.to === null ? "began" : "is over");
    if (gap.channel === "mempool" && gap.to !== null) readPending(gap.to);
  });
  on("heartbeat", () => {});
}

// The pending list, once it is newer than the moment given. Follow nextCursor for more than 100.
async function readPending(after) {
  for (;;) {
    const res = await fetch(API + "/v1/mempool/transactions?limit=100", { cache: "no-store" });
    if (res.ok) {
      const list = await res.json();
      list.items.forEach((tx) => pending.add(tx.txid));
      if (list.asOf > after) return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
}

connect();`;

const PARAMS: ApiParam[] = [
  {
    name: "channels",
    kind: "query",
    type: "comma-separated channels",
    required: false,
    description:
      "Any of `blocks`, `mempool`, `mined` and `swaps`, with commas. Default: `blocks,mempool`. `mined` needs `blocks`.",
  },
  {
    name: "lastEventId",
    kind: "query",
    type: "string",
    required: false,
    description:
      "The last `id` you received, to continue after it. The `Last-Event-ID` header, which browsers send by themselves, wins over it.",
  },
];

export const STREAM_GROUP: ApiGroup = {
  id: "stream",
  label: "Live stream",
  endpoints: [
    {
      id: "stream",
      method: "GET",
      path: "/v1/stream",
      title: "Blocks, transactions and swaps as they happen",
      description:
        "One connection that stays open (server-sent events) and tells you within seconds of a new block, a reorg or a transaction our node lists as pending. On request also of every mined transaction, and of swaps in and out of Zcash. When we could not watch, it says so.",
      params: PARAMS,
      exampleResponse: `{
  "network": "mainnet",
  "channels": {
    "blocks": {
      "readAt": 1798647470,
      "vouched": true,
      "gaps": [],
      "limits": "A block can still be undone by a reorg: wait for confirmations. A reorg undone between two of our reads, a second apart, is not announced. If our node were cut off from the network, this would look like a quiet chain."
    },
    "mempool": {
      "readAt": 1798647470,
      "vouched": true,
      "gaps": [],
      "limits": "Our own node's mempool. About 1% of mined transactions (402 of 39,786 counted on 2026-12-30) were never listed by our node first and are never announced. One that leaves and returns is not announced again, leaving is not announced, and an event can come after the block that holds the transaction."
    }
  },
  "resumed": false,
  "blocks": [
    { "height": 3731779, "hash": "0000000000349789328fad2ad58301541e6d014edd25c3c16ee0c7f3fe49cc7b" },
    { "height": 3731778, "hash": "00000000007d46c256f5faead28d73ddb90f5f2d90a70752c5a5fe6e2d45bc85" }
  ],
  "asOf": 1798647470
}`,
      notes: [
        '**Start:** connect first. `hello` comes first and lists our newest 101 blocks: take your chain from it, not from a page read earlier. Then read `/v1/mempool/transactions` with `cache: "no-store"` until its `asOf` is later than `hello`\'s. A transaction can reach you both ways. With the other channels, read `/v1/crosschain/transfers`, and the transactions of each block in `hello` that you have not read. Do all this again after any `hello` whose `resumed` is false.',
        "**`block`** joined our chain; the rest of it is at `/v1/blocks/{heightOrHash}`. If its `prevHash` is not your newest block, start again. **`reorg`** lists blocks that left the chain, newest first; the ones that replace them follow as `block` events, sometimes seconds later. Wait for confirmations before you act on a block.",
        "**`transaction`** is one our node newly lists as pending. `kind` is null when we could not read the body within about 5 seconds; every null has its reason in `unknowns`.",
        "**`mined`** follows a `block` with all its transactions, as `/v1/blocks/{heightOrHash}/transactions` lists them. When `transactions` is null, read `reread`. A `reorg` undoes them with their block.",
        "**`swap`** is a completed swap in or out of Zcash, as `/v1/crosschain/transfers` lists it, minutes after it happened. Add it, or replace the one with the same `id`: `revised` true means that we sent it before and something in it changed, maybe before you connected.",
        "**`gap`** means we could not watch, or cannot tell. `to` is null while it lasts, and a second event with `to` set ends it; one already over comes as a single event with `to` set. After a `mempool` gap read `reread` again: transactions may have come and gone unseen. What the other channels send after a gap is late but complete: if blocks are not, you get a `reset`; only after `venue-silent` may swaps be missing for good. Reasons: `not-watching`, `read-failed` (our database did not answer, or gave blocks that do not link), `index-behind` (our node has blocks our index lacks), `venue-silent` (the swap protocol named in `venue` has not answered us for ten minutes).",
        "**`reset`** means we cannot continue from where you were: `id-not-kept` (too old, or we restarted), `other-channels` (an id is only good for the channels it was given for) or `blocks-skipped` (it carries the new list). Start again.",
        "**`heartbeat`** comes every 20 seconds. `vouched` false means that we cannot say the channel is complete right now: a gap is open, our index has been behind our node for 10 seconds, or something is waiting to be sent. If you hear nothing for a minute, reconnect.",
        "**Coming back:** events are kept for ten minutes, at most 5,000 per channel. Opening more than 10 connections from one address closes the oldest. We end every connection after about an hour, and at each release; come back with your last id. A browser's `EventSource` does that by itself, but gives up for good on a 429 or a 503: create a new one, as the example does. In other languages use a server-sent events client, ignore fields and events you do not know, and wait as long as `retry` says.",
      ],
      stream: { example: EVENTS, client: CLIENT },
    },
    streamWebSocket(PARAMS),
  ],
};
