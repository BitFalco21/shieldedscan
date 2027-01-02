import type { ApiGroup } from "../types";

export const NETWORK_GROUP: ApiGroup = {
  id: "network",
  label: "Network",
  endpoints: [
    {
      id: "fees",
      method: "GET",
      path: "/v1/network/fees",
      title: "ZIP-317 conventional fees",
      description:
        "ZIP 317's fee convention: 1,000 zatoshis per logical action, at least two, from block 3,590,000 (5,000 before). It is a wallet standard, not consensus and not a mempool estimate.",
      params: [],
      exampleResponse: `{
  "standard": "ZIP-317 conventional fee",
  "marginalFeeZat": 1000,
  "marginalFeeSinceHeight": 3590000,
  "previousMarginalFeeZat": 5000,
  "graceActions": 2,
  "formula": "conventionalFeeZat = marginalFeeZat * max(graceActions, logicalActions)",
  "logicalActions": "ceil(transparent input bytes / 160) or ceil(transparent output bytes / 34), whichever is larger, + 2 per Sprout joinsplit + max(Sapling spends, Sapling outputs) + Orchard actions + Ironwood actions; a version 7 transaction counts its inputs as ceil((5 × legacy input bytes + post-quantum input bytes) / 800) and adds 42 output bytes per post-quantum output",
  "examples": [
    { "description": "typical fully shielded transaction (2 actions)", "logicalActions": 2, "conventionalFeeZat": 2000 },
    { "description": "six logical actions, as in the Orchard-to-Ironwood migration of mainnet block 3,428,150 (4 Orchard + 2 Ironwood), which paid 30,000 at the earlier 5,000 per action", "logicalActions": 6, "conventionalFeeZat": 6000 }
  ],
  "notes": ["…"],
  "asOf": 1753795200
}`,
    },
    {
      id: "prices",
      method: "GET",
      path: "/v1/prices/daily",
      title: "Daily ZEC/USD closes since launch",
      description:
        "Every day from 2016-10-29 to yesterday, with **no gaps**. There is no canonical daily ZEC price: two reputable free sources disagree by a median 2.2% on the same day.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First day, inclusive.",
          example: "2026-07-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "Last day, inclusive.",
        },
        {
          name: "currency",
          kind: "query",
          type: "usd | eur | btc | …",
          required: false,
          description:
            "Default usd. Any other adds `close` in that currency to each row — the USD close times that day's reference rate, with `rateDay` naming the day the rate was published — and gives the all-time pair in it. An unknown currency is a 400 listing the ones held.",
        },
      ],
      exampleResponse: `{
  "items": [
    { "day": "2026-07-01", "usd": 416.63, "source": "yahoo" },
    { "day": "2026-07-02", "usd": 434.2, "source": "yahoo" }
  ],
  "firstDay": "2026-07-01",
  "lastDay": "2026-07-02",
  "availableFrom": "2016-10-29",
  "availableTo": "2026-08-11",
  "sources": ["yahoo"],
  "maxRows": 1000,
  "truncated": false,
  "allTimeHigh": { "day": "2016-10-29", "usd": 2239.29, "source": "coincodex" },
  "allTimeLow": { "day": "2019-01-02", "usd": 24.5, "source": "yahoo" },
  "currency": "usd",
  "asOf": 1753795200
}`,
      notes: [
        "**`firstDay`/`lastDay` describe the page you were handed; `availableFrom`/`availableTo` describe the whole series.** They differ whenever the answer is capped: with no range given you get the 1,000 newest rows, so `firstDay` sits years after `availableFrom`. Read the `available*` pair to learn what exists, then page to it with `from`/`to` — nothing is unreachable. Treating `firstDay` as the start of the history is the mistake this pair exists to prevent, and `truncated` alone cannot prevent it, because a boolean says that there is more and not how much.",
        "`yahoo` is the ZEC-USD daily close and covers 2017-11-09 onward; `coincodex` fills 2016-10-29 to 2017-11-08, the launch year no free source covers with real closes. The split is visible in every row rather than hidden behind one label — and the two agree within 6% where they meet.",
        "Verified against Kraken's real traded daily closes over the 721 days that source reaches: median difference 0.12%, correctly aligned to the close of the named day. The 376 `coincodex` days before 2017-11-09 have no independent free source to check against, so treat them as the best available rather than as confirmed.",
        "Launch-era prices are genuinely extreme — 2016-10-29 closed near $2,239 on a supply of a few thousand ZEC. That is the chain's real history, not a data error, and it is stored unsmoothed.",
      ],
      toolNotes: [
        "`firstDay`/`lastDay` describe the page; `availableFrom`/`availableTo` describe the whole series. Without `from`/`to` you get the 1,000 newest rows: reach older days with `from`/`to`.",
        "Each row names its source: `yahoo` from 2017-11-09, `coincodex` before. Launch-era prices are real, not errors (2016-10-29 closed near $2,239).",
      ],
    },
    {
      id: "halving",
      method: "GET",
      path: "/v1/network/halving",
      title: "Next halving and the subsidy split",
      description:
        "Blocks and estimated time to the next halving, and the block subsidy now and after it: split between the miner, the funding streams and the lockbox, each share with both its terms, and every stream with the node's own label and ZIP link.",
      params: [],
      exampleResponse: `{
  "height": 3533753,
  "halvingHeight": 6132390,
  "blocksRemaining": 2598637,
  "estimatedSecondsRemaining": 65478446,
  "estimatedAt": "2028-11-24T13:07:26.000Z",
  "currentSubsidy": {
    "totalZat": 156250000,
    "minerZat": 125000000,
    "fundingStreamsZat": 12500000,
    "lockboxZat": 18750000,
    "minerShare": { "pct": 80, "numerator": 125000000, "denominator": 156250000 },
    "fundingStreamsShare": { "pct": 8, "numerator": 12500000, "denominator": 156250000 },
    "lockboxShare": { "pct": 12, "numerator": 18750000, "denominator": 156250000 },
    "fundingStreams": [
      {
        "recipient": "Zcash Community Grants NU6",
        "specification": "https://zips.z.cash/zip-1015",
        "valueZat": 12500000,
        "address": "t3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow",
        "share": { "pct": 8, "numerator": 12500000, "denominator": 156250000 }
      }
    ],
    "lockboxStreams": [
      {
        "recipient": "Lockbox NU6",
        "specification": "https://zips.z.cash/zip-1015",
        "valueZat": 18750000,
        "address": null,
        "share": { "pct": 12, "numerator": 18750000, "denominator": 156250000 }
      }
    ]
  },
  "nextSubsidy": {
    "totalZat": 26041666,
    "minerZat": 26041666,
    "fundingStreamsZat": 0,
    "lockboxZat": 0,
    "minerShare": { "pct": 100, "numerator": 26041666, "denominator": 26041666 },
    "fundingStreamsShare": { "pct": 0, "numerator": 0, "denominator": 26041666 },
    "lockboxShare": { "pct": 0, "numerator": 0, "denominator": 26041666 },
    "fundingStreams": [],
    "lockboxStreams": []
  },
  "events": [
    {
      "kind": "block-time-change",
      "height": 653600,
      "at": 1576101005,
      "atUtc": "2019-12-11T21:50:05.000Z",
      "before": { "totalZat": 1250000000, "minerZat": 1000000000, "fundingStreamsZat": 250000000, "lockboxZat": 0 },
      "after": { "totalZat": 625000000, "minerZat": 500000000, "fundingStreamsZat": 125000000, "lockboxZat": 0 }
    },
    {
      "kind": "halving",
      "height": 1046400,
      "at": 1605702856,
      "atUtc": "2020-11-18T12:34:16.000Z",
      "before": { "totalZat": 625000000, "minerZat": 500000000, "fundingStreamsZat": 125000000, "lockboxZat": 0 },
      "after": { "totalZat": 312500000, "minerZat": 250000000, "fundingStreamsZat": 62500000, "lockboxZat": 0 }
    },
    {
      "kind": "halving",
      "height": 2726400,
      "at": 1732359779,
      "atUtc": "2024-11-23T11:02:59.000Z",
      "before": { "totalZat": 312500000, "minerZat": 250000000, "fundingStreamsZat": 62500000, "lockboxZat": 0 },
      "after": { "totalZat": 156250000, "minerZat": 125000000, "fundingStreamsZat": 12500000, "lockboxZat": 18750000 }
    },
    {
      "kind": "halving",
      "height": 6132390,
      "at": null,
      "atUtc": null,
      "before": { "totalZat": 52083333, "minerZat": 41666668, "fundingStreamsZat": 0, "lockboxZat": 10416665 },
      "after": { "totalZat": 26041666, "minerZat": 26041666, "fundingStreamsZat": 0, "lockboxZat": 0 }
    }
  ],
  "asOf": 1793205600
}`,
      notes: [
        "The halving height is a consensus constant, boundary-verified against the live node: `getblocksubsidy(6132389)` = 0.52083333 ZEC, `getblocksubsidy(6132390)` = 0.26041666 ZEC. NU7's 25-second blocks moved it from 4,406,400 without moving its date.",
        "`estimatedAt` runs the recent observed block time until NU7 (block 3,543,405) and NU7's 25-second target after it, and is labelled an estimate — real block times wander.",
        "`events` lists every subsidy change so far and the next halving, oldest first, each with the block's own timestamp. Blossom (653,600) and NU7 (3,543,405) are `block-time-change`: the per-block subsidy fell with the block interval, so issuance per day did not move — neither is a halving.",
        "**`nextSubsidy` shows no streams because both lockbox streams end at block 6,132,390, the halving, and the ZIP 214 funding stream ended earlier, at NU8 (block 3,685,000), which sends its 8% to the FDLDF lockbox instead (ZIP 1018).** That means the streams as currently legislated run out there, not that miners keep the whole subsidy permanently; whatever follows would be set by a future ZIP.",
        "`recipient` and `specification` are the **node's own label and ZIP link** for a stream, passed through unchanged: they can name an earlier revision than the one in force, and a node release can change them with no change to consensus. The amounts, shares and addresses are consensus and do not change with them. Nothing here rewrites them, because a mapping of our own would assert one consensus does not publish.",
        "`address` is null on a lockbox stream: it is paid into a value pool rather than to an address, which is why no transaction can spend it. From NU8 there are two: the NU6 lockbox and the FDLDF lockbox (ZIP 1018).",
        'The three `*Share` fields exist so no caller has to divide. They were added 2026-08-14 after the four zatoshi figures alone left the question "what share of the block reward goes to funding streams" unanswerable to a consumer forbidden from doing its own arithmetic.',
      ],
      toolNotes: [
        "`estimatedAt` is an estimate at 25-second blocks; the halving height (6,132,390) is exact.",
        "`events` lists every subsidy change so far and the next halving. Blossom (653,600) and NU7 (3,543,405) are `block-time-change`, not halvings: issuance per day did not change.",
        "`nextSubsidy` has no streams: grants ended at NU8, lockboxes end at the halving.",
        "A stream's `recipient` and `specification` can name an earlier revision; the amounts are consensus. Use the `*Share` fields rather than dividing.",
      ],
    },
    {
      id: "mining",
      method: "GET",
      path: "/v1/network/mining",
      title: "Mining terms at the tip",
      description:
        "The tip's difficulty, the network's solution rate (Equihash yields solutions, not hashes), the miner's share of the block subsidy, the height it next changes, and the observed block interval.",
      params: [],
      exampleResponse: `{
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/mining-cost"
  },
  "data": {
    "readAtHeight": 3506042,
    "difficulty": 314629595.32164675,
    "networkSolutionRate": {
      "solPerSecond": 35507129603,
      "basis": "node"
    },
    "minerSubsidy": {
      "zat": 125000000,
      "zec": "1.25000000"
    },
    "subsidyChangesAtHeight": 3543405,
    "observedBlockIntervalSeconds": 75.3312885210799,
    "priceUsd": 1328.17
  },
  "unknowns": {},
  "notes": [
    "networkSolutionRate.basis is node when the node reported it (getnetworksolps over its trailing window) and estimated when derived from difficulty at the observed interval.",
    "minerSubsidy is the miner's share of the block subsidy only; fees are on top and funding streams are not included."
  ],
  "asOf": 1791117398
}`,
      notes: [
        "`networkSolutionRate.basis` is `node` when the node reported it and `estimated` when derived from difficulty.",
        "`minerSubsidy` excludes fees and the funding streams.",
      ],
    },
  ],
};
