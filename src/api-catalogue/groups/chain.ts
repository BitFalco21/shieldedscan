import { API_BASE_URL, CURL } from "../base-url";
import type { ApiGroup } from "../types";

export const CHAIN_GROUP: ApiGroup = {
  id: "chain",
  label: "Chain",
  endpoints: [
    {
      id: "chain-info",
      method: "GET",
      path: "/v1/chain",
      title: "Chain header facts",
      description:
        "Tip height and hash, circulating supply, and the live stats. The price and 24h figures can be null, with the reason `unmeasured`.",
      params: [],
      exampleResponse: `{
  "height": 3432911,
  "bestBlockHash": "00000000015f…",
  "lastBlockTimestamp": 1785925125,
  "circulatingSupplyZat": 1631092708439746,
  "priceUsd": 121.34,
  "priceChange24hPct": -1.2,
  "txCount24h": 4441,
  "fullyShieldedPct24h": 6.2,
  "asOf": 1785925130
}`,
    },
    {
      id: "blocks",
      method: "GET",
      path: "/v1/blocks",
      title: "Blocks, newest first",
      description:
        "Pages by height, or from a point in time with `at`. Each block states its fees; on a page our index cannot state yet, `totalFeeZat` is null with reason `omitted` (the block detail has it). The miner is named on the coinbase's own evidence: `shielded` means a ZIP-213 coinbase whose payee is not public.",
      params: [
        {
          name: "at",
          kind: "query",
          type: "YYYY-MM-DD | YYYY-MM-DDTHH:MM:SSZ | unix seconds",
          required: false,
          description:
            "Start at the newest block stamped at or before this instant. A bare day means the end of that UTC day. Echoed as `at: {time, height}`; `height` is null before genesis. Not combinable with a cursor.",
          example: "2026-09-15",
        },
        {
          name: "limit",
          kind: "query",
          type: "1\u2013100",
          required: false,
          description: "Rows per page; default 25.",
        },
        {
          name: "cursor",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Next page: the nextCursor you were given.",
        },
        {
          name: "before",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Page older than this cursor (comes back as nextCursor).",
        },
        {
          name: "after",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Page newer than this cursor (comes back as prevCursor).",
        },
      ],
      exampleResponse: `{
  "items": [
    {
      "height": 3484794,
      "hash": "000000000004c30b899e8464f06be21e3321e4902a55650db12e1c73842db1a5",
      "prevHash": "0000000000385ceeaafae1bc7f7c086457e4373742bebc05fbf438fd461819fb",
      "timestamp": 1789516710,
      "sizeBytes": 159775,
      "txCount": 5,
      "difficulty": 210739985.2653873,
      "minerKind": "transparent",
      "minerAddress": "t1XQZdZMnzXBcL8yx2PR27dSNrqctgwLgux",
      "coinbaseTag": "🌸/Mined by Luxor/",
      "contents": {
        "transparent": 3,
        "mixed": 1,
        "shielded": 1,
        "pools": {
          "ironwood": 2,
          "orchard": 0,
          "sapling": 0,
          "sprout": 0
        }
      },
      "totalFeeZat": 521900,
      "blockRewardZat": 138021900,
      "minerRewardZat": 125521900,
      "fundingStreams": [
        {
          "address": "t3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow",
          "valueZat": 12500000
        }
      ]
    }
  ],
  "nextCursor": "MzQ4NDc5NHwzNDg0Nzk0",
  "prevCursor": "MzQ4NDc5NHwzNDg0Nzk0",
  "at": {
    "time": 1789516799,
    "height": 3484794
  },
  "asOf": 1791200703
}`,
    },
    {
      id: "block-detail",
      method: "GET",
      path: "/v1/blocks/{heightOrHash}",
      title: "One block",
      description:
        "`totalFeeZat`: null, never 0, if an input is unresolved. `blockRewardZat`: the coinbase's payout, no lockbox credits. `poolBalances`: each pool after it.",
      params: [
        {
          name: "heightOrHash",
          kind: "path",
          type: "int | hex64",
          required: true,
          description: "Block height or block hash.",
          example: "3428150",
        },
      ],
      exampleResponse: `{
  "height": 3428150,
  "hash": "0000000000a1…",
  "txCount": 7,
  "minerKind": "transparent",
  "contents": {
    "transparent": 1,
    "mixed": 0,
    "shielded": 6,
    "pools": { "ironwood": 6, "orchard": 6, "sapling": 0, "sprout": 0 }
  },
  "totalFeeZat": 180000,
  "poolBalances": {
    "transparentZat": 1251727949809515, "sproutZat": 2263726786698, "saplingZat": 59217891137121,
    "orchardZat": 366117014554560, "ironwoodZat": 2321766586, "lockboxZat": 5282831250000,
    "fdldfZat": null, "shieldedZat": 427600954244965
  },
  "unknowns": { "poolBalances.fdldfZat": "nonexistent" },
  "asOf": 1785925130
}`,
    },
    {
      id: "block-transactions",
      method: "GET",
      path: "/v1/blocks/{heightOrHash}/transactions",
      title: "One block's transactions",
      description:
        "A block's transactions, a page at a time, optionally only those that used one shielded pool.",
      params: [
        {
          name: "heightOrHash",
          kind: "path",
          type: "int | hex64",
          required: true,
          description: "Block height or block hash.",
          example: "3428150",
        },
        {
          name: "pool",
          kind: "query",
          type: "ironwood | orchard | sapling | sprout",
          required: false,
          description: "Only the block's transactions that used this shielded pool.",
        },
        {
          name: "limit",
          kind: "query",
          type: "1\u2013100",
          required: false,
          description: "Rows per page; default 25.",
        },
        {
          name: "cursor",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Next page: the nextCursor you were given.",
        },
        {
          name: "before",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Page older than this cursor (comes back as nextCursor).",
        },
        {
          name: "after",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Page newer than this cursor (comes back as prevCursor).",
        },
      ],
      exampleResponse: `{
  "items": [
    {
      "txid": "25d87ba67830…",
      "blockHeight": 3428150,
      "kind": "shielded",
      "direction": "shielded",
      "pools": ["ironwood", "orchard"],
      "feeZat": 30000
    }
  ],
  "nextCursor": null,
  "prevCursor": null,
  "asOf": 1785925130
}`,
    },
    {
      id: "transactions",
      method: "GET",
      path: "/v1/transactions",
      title: "Transactions, filtered by kind, pool and day",
      description:
        "The whole chain's transactions, newest first, by kind, shielded pool used and window of UTC days; a page of a rare kind is still full. `filters` echoes what was applied. No value field: a fully shielded row has no public amount. A null feeZat carries its reason: `nonexistent` on a coinbase, `indeterminate` where an input cannot be resolved.",
      params: [
        {
          name: "kind",
          kind: "query",
          type: "transparent | shielded | mixed | shielding | unshielding | coinbase",
          required: false,
          description:
            "Omit for all kinds. `shielding` and `unshielding` narrow `mixed` by which way value crossed the shielded boundary; neither covers the ~0.09% of mixed transactions whose pools moved in opposite directions, which are reachable under `mixed` alone.",
          example: "shielded",
        },
        {
          name: "pool",
          kind: "query",
          type: "ironwood | orchard | sapling | sprout",
          required: false,
          description:
            "Only transactions that used this shielded pool — carried a bundle in it, whatever crossed. A pool migration uses both of its pools, so it is in both lists. Not combinable with kind=transparent, which uses no pool.",
          example: "ironwood",
        },
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First UTC day to include.",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "Exclusive: the first UTC day NOT included.",
        },
        {
          name: "limit",
          kind: "query",
          type: "1\u2013100",
          required: false,
          description: "Rows per page; default 25.",
        },
        {
          name: "cursor",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Next page: the nextCursor you were given.",
        },
        {
          name: "before",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Page older than this cursor (comes back as nextCursor).",
        },
        {
          name: "after",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Page newer than this cursor (comes back as prevCursor).",
        },
      ],
      exampleResponse: `{
  "items": [
    {
      "txid": "f16d2a55f3c2…",
      "blockHeight": 3432905,
      "blockHash": "000000000201…",
      "timestamp": 1785924684,
      "sizeBytes": 1841,
      "kind": "shielded",
      "direction": "shielded",
      "pools": ["ironwood", "orchard"],
      "feeZat": 20000
    }
  ],
  "nextCursor": "MTc4NTkyNDY4NHxmMTZk…",
  "prevCursor": null,
  "filters": { "kind": "shielded", "pool": null, "from": null, "to": null },
  "asOf": 1785925130
}`,
    },
    {
      id: "transaction-detail",
      method: "GET",
      path: "/v1/transactions/{txid}",
      title: "One transaction",
      description:
        "The full structure: transparent inputs and outputs (`address: null` where a script names no single address; a post-quantum entry carries its `tu` address and, in `pqLock` (otherwise null), the lock that address encodes), shielded bundles (`valueBalanceZat` is what the pool gained, negative when value left it), and the fee. `summary` says in one sentence what the transaction did, built only from what the chain states, and what it does not record; `crosschain` lists the public swaps it is the Zcash leg of. `lockTime` can be null on index-served rows: not carried in that view.",
      params: [
        {
          name: "txid",
          kind: "path",
          type: "hex64",
          required: true,
          description: "Transaction id.",
          example: "25d87ba678308c4b88b5b3cfebf4eda388d2e3523f2cf93c03ea2894b0fe8a1e",
        },
        {
          name: "inputsFrom",
          kind: "query",
          type: "integer",
          required: false,
          description:
            "Ordinal offset into transparentInputs. Sides are capped at 1,000 entries; a capped one carries truncated.transparentInputs.resumeWith, the value to send.",
        },
        {
          name: "outputsFrom",
          kind: "query",
          type: "integer",
          required: false,
          description: "Ordinal offset into transparentOutputs. Same contract as inputsFrom.",
        },
        {
          name: "include",
          kind: "query",
          type: "raw",
          required: false,
          description:
            "Adds the serialised transaction hex. All callers share about 1 MB of hex a second; past that the answer is a 503 with Retry-After.",
        },
      ],
      exampleResponse: `{
  "txid": "25d87ba67830…",
  "blockHeight": 3428150,
  "kind": "shielded",
  "direction": "shielded",
  "pools": ["ironwood", "orchard"],
  "feeZat": 30000,
  "transparentInputs": [],
  "transparentOutputs": [],
  "bundles": {
    "sprout": null,
    "sapling": null,
    "orchard": { "actions": 4, "valueBalanceZat": -300030000 },
    "ironwood": { "actions": 2, "valueBalanceZat": 300000000 }
  },
  "summary": {
    "text": "Migrated 3.00 ZEC from Orchard into Ironwood.",
    "notOnChain": "Who moved it. The amount is the pools’ own published balances, so naming it reveals no one."
  },
  "crosschain": { "total": 0, "transfers": [] },
  "asOf": 1785925130
}`,
      notes: [
        "`rawHex`, often 9 KB or more, rides only with `include=raw`.",
        "A 404 for a 64-hex id carries `hubQueue`: what a zero-indexer hub says about it. `queued` means the hub holds it for its next batch, so it is in no node's mempool yet; `published`, the hub has published it (ask again shortly); `found`, it arrived here during the lookup (ask again); `unknown`, the hub does not hold it either; `unavailable`, the hub could not be asked; `off`, this API asks no hub. `nextFlushHeight` and `blocksToFlush` are estimates, set only when queued.",
      ],
      // The tool does not offer include=raw (MCP_EXCLUDED_PARAMS), so it carries no note about it.
      toolNotes: [
        "A 404 carries `hubQueue`: `queued` = a zero-indexer hub holds it until about `nextFlushHeight`.",
      ],
    },
    {
      id: "address",
      method: "GET",
      path: "/v1/addresses/{address}",
      title: "One address",
      description:
        "A transparent address answers with exact balances, its `rank` on the transparent rich list, its transaction count, and the first and last block it appears in. `balanceZat` and `txCount` (every address, emptied ones too) are current; `rank` is as of `rankAsOfHeight`, the height the rich list's balances cover. A shielded or unified address answers 200 with an explanation and NO balance keys: its history is encrypted by the protocol, not hidden by this API. A unified address also lists its `receivers`, public because they are the address; which one a payment used is not. A post-quantum `tu1…` address (NU8) is public like a transparent one: balances, `txCount`, `spendCount` (spends on chain; for a single-key address, a floor on its key's signatures), `rank` and its `pqLock`.",
      params: [
        {
          name: "address",
          kind: "path",
          type: "t1… | tu1… | zs… | u1…",
          required: true,
          description: "Any Zcash address.",
          example: "t1a7HnBdsBSvkGZQXD5vPYqoWRvnpG555Jy",
        },
      ],
      exampleResponse: `{
  "kind": "transparent",
  "address": "t1a7HnBdsBSv…",
  "balanceZat": 1240310000,
  "totalReceivedZat": 98421356000,
  "totalSentZat": 97181046000,
  "rank": 4127,
  "txCount": 812,
  "rankAsOfHeight": 3447900,
  "firstSeen": { "height": 1188632, "timestamp": 1607212800 },
  "lastSeen": { "height": 3447611, "timestamp": 1785911912 },
  "asOf": 1785925130
}`,
    },
    {
      id: "address-transactions",
      method: "GET",
      path: "/v1/addresses/{address}/transactions",
      title: "An address's history",
      description:
        "A transparent address's transactions, newest first, a page at a time from the chain index. No total count.",
      params: [
        {
          name: "address",
          kind: "path",
          type: "t1…",
          required: true,
          description:
            "A transparent address. Shielded addresses have no history to list — by design.",
          example: "t1a7HnBdsBSvkGZQXD5vPYqoWRvnpG555Jy",
        },
        {
          name: "limit",
          kind: "query",
          type: "1\u2013100",
          required: false,
          description: "Rows per page; default 25.",
        },
        {
          name: "cursor",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Next page: the nextCursor you were given.",
        },
        {
          name: "before",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Page older than this cursor (comes back as nextCursor).",
        },
        {
          name: "after",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Page newer than this cursor (comes back as prevCursor).",
        },
      ],
      exampleResponse: `{
  "items": [
    {
      "txid": "658732282e2e…",
      "blockHeight": 3432881,
      "kind": "transparent",
      "direction": null,
      "pools": [],
      "feeZat": 20000
    }
  ],
  "nextCursor": "MzQzMjg4MXw2NTg3…",
  "prevCursor": null,
  "asOf": 1785925130
}`,
    },
    {
      id: "address-unspent",
      method: "GET",
      path: "/v1/addresses/{address}/unspent",
      title: "An address's unspent outputs",
      description:
        "Every coin a public address holds, as of one block: what a program needs to build a transaction. The list is always whole, oldest first. An address that holds nothing answers 200 with `count: 0`. Past 10,000 entries of history, payments in and out together, the answer is a 422, never a shortened list.",
      params: [
        {
          name: "address",
          kind: "path",
          type: "t1… | t3… | tu1…",
          required: true,
          description: "A transparent or post-quantum address. A shielded one has no public coins.",
          example: "t3ev37Q2uL1sfTsiJQJiWJoFzQpDhmnUwYo",
        },
      ],
      exampleResponse: `{
  "address": "t3ev37Q2uL1s…",
  "pqLock": null,
  "block": { "height": 3738782, "hash": "0000000000a46f1f…" },
  "count": 11,
  "totalZat": 7086287295000,
  "unspent": [
    {
      "txid": "525f440283b4…",
      "outputIndex": 4,
      "valueZat": 787500000000,
      "scriptHex": "a914df3f053f…8087",
      "blockHeight": 3146400
    }
  ],
  "asOf": 1798823045
}`,
      notes: [
        "The example shows the first of the address's eleven coins; the answer holds them all.",
        "A `u1…` address is refused: if it has a transparent receiver, the refusal names the `t1…` or `t3…` address to ask with.",
        "For a post-quantum address, `address` is the `tu1…` of its lock alone: it differs from the one you sent when that also has a shielded receiver.",
        "Confirmed coins only, and `totalZat` is not always spendable: a pending transaction may already spend one (watch the address over the WebSocket), and a mining reward has rules of its own, 100 confirmations among them. The list does not mark rewards: a transaction whose `kind` is `coinbase` is one.",
        "`scriptHex` is null on a post-quantum coin, which has a lock (`pqLock`) and no script.",
        "`txid` is written as everywhere on this API. A transaction's raw bytes hold it reversed.",
      ],
    },
    {
      id: "address-export",
      method: "GET",
      path: "/v1/addresses/{address}/export",
      title: "An address's whole history, as a file",
      description:
        "Every transaction of one transparent address, oldest first, as CSV (the default) or JSON: what each paid the address, what its inputs spent, the net, and the fee. Up to 10,000 transactions; past that the answer is a 422 with the count and a ready DuckDB query over the open dataset.",
      params: [
        {
          name: "address",
          kind: "path",
          type: "t1… | t3…",
          required: true,
          description: "A transparent address. A shielded one has no public history.",
          example: "t1a7HnBdsBSvkGZQXD5vPYqoWRvnpG555Jy",
        },
        {
          name: "format",
          kind: "query",
          type: "csv | json",
          required: false,
          description: "Default csv.",
        },
      ],
      exampleResponse: `{
  "dataset": "address-transactions-history",
  "request": "${API_BASE_URL}/v1/addresses/t1a7HnBdsBSv…/export?format=json",
  "dataHeight": 3447900,
  "transactions": 812,
  "columns": [
    { "name": "block_height", "type": "int", "empty": [] },
    { "name": "sent_zat", "type": "zat", "empty": ["indeterminate"] }
  ],
  "rows": [
    {
      "block_height": 1188632,
      "block_time_utc": "2020-12-06T00:00:00Z",
      "txid": "658732282e2e…",
      "tx_kind": "transparent",
      "received_zat": 98421356000,
      "sent_zat": 0,
      "net_zat": 98421356000,
      "tx_fee_zat": 10000
    }
  ],
  "rowCount": 812,
  "unknowns": {}
}`,
      notes: [
        "CSV columns: `block_height,block_time_utc,txid,tx_kind,received_zat,sent_zat,net_zat,tx_fee_zat`. An empty cell is NULL, never 0.",
        `\`${CURL} -fo history.csv ${API_BASE_URL}/v1/addresses/t1a7HnBdsBSvkGZQXD5vPYqoWRvnpG555Jy/export\` — \`-f\` makes a refusal fail instead of saving the error as the file.`,
        "A transfer that breaks off (a failure, or the 60-second limit) ends without its last chunk, so curl reports it incomplete: a short file never looks whole.",
      ],
    },
    {
      id: "address-activity",
      method: "GET",
      path: "/v1/addresses/{address}/activity",
      title: "One address over a window",
      description:
        "A transparent address's transactions, value received, value sent and net change over any window of UTC days, with the heights the window resolved to and the address's lifetime transaction count.",
      params: [
        {
          name: "address",
          kind: "path",
          type: "t-address",
          required: true,
          description:
            "A transparent address. A shielded one has no public activity and is refused.",
          example: "t1RyCw14wRXrh3mp21uxgr9ynjem7cNUkMH",
        },
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: true,
          description: "First UTC day.",
          example: "2026-09-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: true,
          description: "UTC day the window ends before.",
          example: "2026-10-01",
        },
      ],
      exampleResponse: `{
  "query": {
    "address": "t1RyCw14wRXrh3mp21uxgr9ynjem7cNUkMH",
    "from": "2026-09-01",
    "to": "2026-10-01"
  },
  "window": {
    "fromHeight": 3467591,
    "toHeight": 3501995
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/address/t1RyCw14wRXrh3mp21uxgr9ynjem7cNUkMH"
  },
  "basis": "transparent activity only: value paid to the address and spent from it. Shielded value has no address to file under and is never included.",
  "data": {
    "transactions": 1,
    "lifetimeTransactions": 234,
    "received": {
      "zat": 4279862900000,
      "zec": "42798.62900000"
    },
    "sent": {
      "zat": 0,
      "zec": "0.00000000"
    },
    "net": {
      "zat": 4279862900000,
      "zec": "42798.62900000"
    },
    "firstHeight": 3491523,
    "lastHeight": 3491523
  },
  "unknowns": {},
  "asOf": 1791117401
}`,
      notes: [
        "Transparent activity only: a shielded transaction has no address to file under.",
        "The walk is capped at 20,000 index rows; when the cap bites, `coverage` says which heights the figures cover.",
      ],
      toolNotes: ["Transparent only. Past 20,000 index rows, `coverage` says which heights count."],
    },
    {
      id: "address-balance",
      method: "GET",
      path: "/v1/addresses/{address}/balance",
      title: "An address's balance at any past moment",
      description:
        "What a transparent address held at the end of any UTC day, at any moment, or at any block since 2016, to the zatoshi.",
      params: [
        {
          name: "address",
          kind: "path",
          type: "t-address",
          required: true,
          description: "A transparent address.",
          example: "t1QAk5joXpnMb1nVStBKP7L1zM3Xh6tyHCW",
        },
        {
          name: "at",
          kind: "query",
          type: "YYYY-MM-DD | YYYY-MM-DDTHH:MM:SSZ | unix seconds",
          required: false,
          description: "The moment; a day means its end. This or height.",
          example: "2021-01-01",
        },
        {
          name: "height",
          kind: "query",
          type: "integer",
          required: false,
          description: "A block, counted in.",
        },
      ],
      exampleResponse: `{
  "query": {
    "address": "t1QAk5joXpnMb1nVStBKP7L1zM3Xh6tyHCW",
    "at": "2021-01-01",
    "height": null
  },
  "block": {
    "height": 1097342,
    "hash": "0000000000aa6fba1043920aa73e01d1a033d7dd938402e3e472dc77a32f8b50",
    "timestamp": 1609545586
  },
  "coverage": { "status": "complete", "notes": [] },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/address/t1QAk5joXpnMb1nVStBKP7L1zM3Xh6tyHCW"
  },
  "basis": "transparent value paid to the address minus value spent from it, over every block up to and including \`block\`.",
  "data": {
    "balance": { "zat": 5223509982297, "zec": "52235.09982297" },
    "lastChangeHeight": 1023092
  },
  "unknowns": {},
  "asOf": 1798646400
}`,
      notes: [
        "`block` is the highest block stamped at or before the moment, the one `/v1/blocks?at=` opens with.",
        "A balance is stated whole or not at all: `null` with `unmeasured` when the address has more entries than one read sums. A balance of 0 whose `lastChangeHeight` is `nonexistent` means nobody had used the address yet.",
      ],
      toolNotes: ["A null balance is unmeasured, never 0."],
    },
    {
      id: "address-extremes",
      method: "GET",
      path: "/v1/addresses/{address}/extremes",
      title: "An address's largest receipt and payment",
      description:
        "The single transaction that moved the most value into this address and the one that moved the most out, by the address's own net change, with the whole transaction's public value beside each.",
      params: [
        {
          name: "address",
          kind: "path",
          type: "t-address",
          required: true,
          description: "A transparent address.",
          example: "t1RyCw14wRXrh3mp21uxgr9ynjem7cNUkMH",
        },
      ],
      exampleResponse: `{
  "query": {
    "address": "t1RyCw14wRXrh3mp21uxgr9ynjem7cNUkMH"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/address/t1RyCw14wRXrh3mp21uxgr9ynjem7cNUkMH"
  },
  "basis": "the address's own net movement per transaction, transparent value only; coinbase payouts included, since a mining reward is a genuine receipt.",
  "data": {
    "lifetimeTransactions": 234,
    "considered": 234,
    "largestReceived": {
      "netChange": {
        "zat": 50756757400000,
        "zec": "507567.57400000"
      },
      "ties": 1,
      "txid": "1d201de0e79e2979532c31eebd7640e48a77908a1c85c2c69d40d89e9cd609bb",
      "height": 3069219,
      "transactionPublicValue": {
        "zat": 50986687769492,
        "zec": "509866.87769492"
      }
    },
    "largestSent": {
      "netChange": {
        "zat": -63980774100000,
        "zec": "-639807.74100000"
      },
      "ties": 1,
      "txid": "d913e08e76ea94896b7ef20e680b806c3e8864adbbc55e900167fefd8389dd10",
      "height": 2889330,
      "transactionPublicValue": {
        "zat": 87294301279739,
        "zec": "872943.01279739"
      }
    }
  },
  "unknowns": {},
  "asOf": 1791117403
}`,
      notes: [
        "Named only when unique: a tie has no single transaction to point at.",
        "For an address with more than 20,000 index rows only the newest are considered, and `coverage` says so.",
      ],
      toolNotes: ["Named only when unique. Past 20,000 index rows, `coverage` says so."],
    },
    {
      id: "search",
      method: "GET",
      path: "/v1/search",
      title: "Resolve an identifier",
      description:
        "Heights, block hashes, txids and addresses. Returns identifiers only; fetch the object from its own endpoint. A miss is `resolvesTo: null` with HTTP 200 — an answer, not an error.",
      params: [
        {
          name: "q",
          kind: "query",
          type: "string",
          required: true,
          description: "Height, 64-hex hash, or address.",
          example: "3428150",
        },
      ],
      exampleResponse: `{
  "query": "3428150",
  "resolvesTo": { "type": "block", "height": 3428150, "hash": "0000000000a1…" },
  "asOf": 1785925130
}`,
    },
  ],
};
