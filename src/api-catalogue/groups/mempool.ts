import type { ApiGroup } from "../types";

export const MEMPOOL_GROUP: ApiGroup = {
  id: "mempool",
  label: "Mempool",
  endpoints: [
    {
      id: "mempool-summary",
      method: "GET",
      path: "/v1/mempool/summary",
      title: "Mempool summary",
      description:
        "Pending count, size, median fee rate, and the privacy mix of a stated sample: counts beside the sample size, never a percentage, never extrapolated.",
      params: [],
      exampleResponse: `{
  "pendingCount": 347,
  "totalSizeBytes": 812340,
  "medianFeeZat": 30000,
  "medianFeeRateZatPerByte": 24.6,
  "composition": {
    "coverage": { "basis": "sample", "sampled": 100, "population": 347, "extrapolated": false },
    "transparent": 61,
    "mixed": 24,
    "shielded": 15
  },
  "asOf": 1753795200
}`,
    },
    {
      id: "mempool-transactions",
      method: "GET",
      path: "/v1/mempool/transactions",
      title: "Mempool transactions",
      description:
        "What our node holds unmined, newest first: arrival, size, fee, kind, and the pending transactions each spends from.",
      params: [
        {
          name: "limit",
          kind: "query",
          type: "1–100",
          required: false,
          description: "Rows per page; default 25.",
          example: "2",
        },
        {
          name: "cursor",
          kind: "query",
          type: "string",
          required: false,
          description: "Next page: the nextCursor you were given.",
        },
      ],
      exampleResponse: `{
  "basis": "Our own node's mempool, not the network's: other nodes hold other transactions. seenAt is when our node accepted a transaction, not when it was sent; after a reorg it takes its pending ones in again, with new times.",
  "pendingCount": 3,
  "items": [
    {
      "txid": "2c728b1171f51ef34e72318c7cbb2897123ce46736ba4d47d062af657a7973e3",
      "seenAt": 1798623304,
      "sizeBytes": 208,
      "feeZat": 2000,
      "feeRateZatPerByte": 9.61538,
      "dependsOn": ["9788ebcbfba80a557f65d059695414321f3c6a81328afdb10a7254ff5065bd9a"],
      "dependsOnCount": 1,
      "kind": null,
      "unknowns": { "kind": "unmeasured" }
    },
    {
      "txid": "9788ebcbfba80a557f65d059695414321f3c6a81328afdb10a7254ff5065bd9a",
      "seenAt": 1798623302,
      "sizeBytes": 9200,
      "feeZat": 3000,
      "feeRateZatPerByte": 0.326087,
      "dependsOn": [],
      "dependsOnCount": 0,
      "kind": "mixed"
    }
  ],
  "nextCursor": "MTc5ODYyMzMwMnw5Nzg4ZWJjYmZiYTgwYTU1N2Y2NWQwNTk2OTU0MTQzMjFmM2M2YTgxMzI4YWZkYjEwYTcyNTRmZjUwNjViZDlh",
  "asOf": 1798623305
}`,
      notes: [
        "One node's mempool. `seenAt` is when OUR node accepted the transaction, not when it was sent. An empty list with `pendingCount` 0 means nothing was pending here at `asOf`; when the node does not answer you get a 503 with `Retry-After`, never an empty list.",
        "One read of the node is shared by all callers for 5 seconds; `asOf` is when it was made. Asking more often returns the same list.",
        "`kind` is null for the first seconds, until we have read the transaction's body. A null `seenAt`, size, fee or dependency means the node did not state it. Every null has its reason in `unknowns`; a fee is never 0 for unknown.",
        "`dependsOn` lists the first 10 pending transactions this one spends from; `dependsOnCount` counts them all.",
        "The list changes between pages. A transaction keeps its place while it stays pending, so following `nextCursor` neither repeats nor skips it, except across a reorg: our node then takes its pending transactions in again, `seenAt` and places change, and the list can be short for a few seconds. If fewer rows than `pendingCount` reach you, start from a fresh first page. One that arrived since your first page is newer, so read a fresh first page for it; one that was mined or dropped is no longer listed. Transactions without a `seenAt` come last.",
      ],
      toolNotes: [
        "Nulls are unmeasured, never 0; `kind` fills within seconds. `dependsOnCount` counts all parents.",
      ],
    },
    {
      id: "mempool-waits",
      method: "GET",
      path: "/v1/mempool/waits",
      title: "How long transactions wait to be mined",
      description:
        "How long our node held transactions before the block that mined them, over a window: percentiles in seconds and the shares mined in the next block and within two, by fee per action and by kind, beside how many never mined.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description:
            "First UTC day. Absent with `to`: the last 7 complete days; alone: when recording began.",
          example: "2026-12-10",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "UTC day the window ends BEFORE. Absent with `from` given: today.",
          example: "2026-12-17",
        },
        {
          name: "interval",
          kind: "query",
          type: "day | month",
          required: false,
          description: "Period of `points`, default month; `day` spans at most 366 days.",
        },
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-12-10",
    "to": "2026-12-17",
    "interval": "month"
  },
  "coverage": {
    "status": "partial",
    "notes": [
      "2,186 of 24,166 blocks are not covered; their 3,275 transactions are in no wait below."
    ],
    "days": {
      "expected": 7,
      "computed": 7,
      "final": 7
    },
    "blocks": {
      "total": 24166,
      "covered": 21980,
      "uncovered": {
        "tipNotSeen": 1132,
        "notWatching": 1004,
        "lateIndexing": 50,
        "noStamp": 0
      }
    },
    "transactions": {
      "total": 36667,
      "covered": 33392,
      "uncovered": {
        "tipNotSeen": 1825,
        "notWatching": 1399,
        "lateIndexing": 51,
        "noStamp": 0
      },
      "measured": 32649,
      "unseen": 515,
      "censored": 228,
      "inconsistent": 0
    }
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/mempool"
  },
  "basis": "One node's view. A wait starts when this explorer's node accepted the transaction and ends at its recorder's first poll (every 3 s) with the block as the tip; it is of transactions that were mined, and \`arrivals\` counts what became of all those first seen in the window, as of when each day was last computed: one mined long after leaving our mempool stays in \`leftUnmined\`. Days are UTC by when our index stored the block. Only covered blocks count: watched for the 15 s before them, seen as the tip and indexed within 15 s; the others are counted under \`uncovered\` by reason. In a covered block a non-coinbase transaction is \`measured\`, \`unseen\` (mined before we listed it, or never sent to our node, so the true waits are slightly shorter), \`censored\` (it arrived while we were not watching) or \`inconsistent\` (its times contradict the block's). A transaction that left and came back keeps its first arrival. Percentiles are nearest-rank whole seconds. \`byFeeTier\` is the fee in zatoshis per max(2, ZIP 317 logical actions); \`unknown\` has no fee or no action count, as every version 7 transaction does for now.",
  "data": {
    "recordingSince": 1796822262,
    "window": {
      "from": "2026-12-10",
      "to": "2026-12-17",
      "toExclusive": true
    },
    "interval": "month",
    "totals": {
      "overall": {
        "transactions": 32649,
        "waitSeconds": {
          "p10": 9,
          "median": 33,
          "p90": 80,
          "p99": 142
        },
        "minedInNextBlock": {
          "pct": 65.23,
          "numerator": 21296,
          "denominator": 32649
        },
        "minedWithinTwoBlocks": {
          "pct": 88.06,
          "numerator": 28750,
          "denominator": 32649
        },
        "waitedOver": {
          "seconds60": 6497,
          "seconds300": 0,
          "seconds600": 0,
          "seconds1800": 0,
          "seconds3600": 0,
          "longestSeconds": 261
        },
        "arrivals": {
          "seen": 35083,
          "leftUnmined": 4,
          "stillHeld": 0,
          "unminedShare": {
            "pct": 0.01,
            "numerator": 4,
            "denominator": 35083
          }
        }
      },
      "byFeeTier": {
        "under1000": {
          "transactions": 5,
          "waitSeconds": {
            "p10": null,
            "median": null,
            "p90": null,
            "p99": null
          },
          "minedInNextBlock": null,
          "minedWithinTwoBlocks": null,
          "arrivals": {
            "seen": 5,
            "leftUnmined": 0,
            "stillHeld": 0,
            "unminedShare": null
          }
        },
        "from1000To4999": {
          "transactions": 6035,
          "waitSeconds": {
            "p10": 9,
            "median": 32,
            "p90": 79,
            "p99": 143
          },
          "minedInNextBlock": {
            "pct": 64.13,
            "numerator": 3870,
            "denominator": 6035
          },
          "minedWithinTwoBlocks": {
            "pct": 87.94,
            "numerator": 5307,
            "denominator": 6035
          },
          "arrivals": {
            "seen": 6409,
            "leftUnmined": 3,
            "stillHeld": 0,
            "unminedShare": {
              "pct": 0.05,
              "numerator": 3,
              "denominator": 6409
            }
          }
        },
        "from5000": {
          "transactions": 26607,
          "waitSeconds": {
            "p10": 9,
            "median": 33,
            "p90": 80,
            "p99": 141
          },
          "minedInNextBlock": {
            "pct": 65.48,
            "numerator": 17423,
            "denominator": 26607
          },
          "minedWithinTwoBlocks": {
            "pct": 88.09,
            "numerator": 23439,
            "denominator": 26607
          },
          "arrivals": {
            "seen": 28634,
            "leftUnmined": 1,
            "stillHeld": 0,
            "unminedShare": {
              "pct": 0,
              "numerator": 1,
              "denominator": 28634
            }
          }
        },
        "unknown": {
          "transactions": 2,
          "waitSeconds": {
            "p10": null,
            "median": null,
            "p90": null,
            "p99": null
          },
          "minedInNextBlock": null,
          "minedWithinTwoBlocks": null,
          "arrivals": {
            "seen": 35,
            "leftUnmined": 0,
            "stillHeld": 0,
            "unminedShare": null
          }
        }
      },
      "byKind": {
        "transparent": {
          "transactions": 17261,
          "waitSeconds": {
            "p10": 9,
            "median": 33,
            "p90": 80,
            "p99": 144
          },
          "minedInNextBlock": {
            "pct": 64.9,
            "numerator": 11203,
            "denominator": 17261
          },
          "minedWithinTwoBlocks": {
            "pct": 88.01,
            "numerator": 15191,
            "denominator": 17261
          }
        },
        "mixed": {
          "transactions": 10809,
          "waitSeconds": {
            "p10": 9,
            "median": 33,
            "p90": 79,
            "p99": 137
          },
          "minedInNextBlock": {
            "pct": 65.62,
            "numerator": 7093,
            "denominator": 10809
          },
          "minedWithinTwoBlocks": {
            "pct": 88.03,
            "numerator": 9515,
            "denominator": 10809
          }
        },
        "fullyShielded": {
          "transactions": 4579,
          "waitSeconds": {
            "p10": 9,
            "median": 32,
            "p90": 79,
            "p99": 143
          },
          "minedInNextBlock": {
            "pct": 65.52,
            "numerator": 3000,
            "denominator": 4579
          },
          "minedWithinTwoBlocks": {
            "pct": 88.32,
            "numerator": 4044,
            "denominator": 4579
          }
        }
      }
    },
    "points": [
      {
        "periodStart": "2026-12-01",
        "overall": {
          "transactions": 32649,
          "waitSeconds": {
            "p10": 9,
            "median": 33,
            "p90": 80,
            "p99": 142
          },
          "minedInNextBlock": {
            "pct": 65.23,
            "numerator": 21296,
            "denominator": 32649
          },
          "minedWithinTwoBlocks": {
            "pct": 88.06,
            "numerator": 28750,
            "denominator": 32649
          }
        }
      }
    ]
  },
  "unknowns": {
    "data.totals.byFeeTier.under1000.waitSeconds.p10": "indeterminate",
    "data.totals.byFeeTier.under1000.waitSeconds.median": "indeterminate",
    "data.totals.byFeeTier.under1000.waitSeconds.p90": "indeterminate",
    "data.totals.byFeeTier.under1000.waitSeconds.p99": "indeterminate",
    "data.totals.byFeeTier.under1000.minedInNextBlock": "indeterminate",
    "data.totals.byFeeTier.under1000.minedWithinTwoBlocks": "indeterminate",
    "data.totals.byFeeTier.under1000.arrivals.unminedShare": "indeterminate",
    "data.totals.byFeeTier.unknown.waitSeconds.p10": "indeterminate",
    "data.totals.byFeeTier.unknown.waitSeconds.median": "indeterminate",
    "data.totals.byFeeTier.unknown.waitSeconds.p90": "indeterminate",
    "data.totals.byFeeTier.unknown.waitSeconds.p99": "indeterminate",
    "data.totals.byFeeTier.unknown.minedInNextBlock": "indeterminate",
    "data.totals.byFeeTier.unknown.minedWithinTwoBlocks": "indeterminate",
    "data.totals.byFeeTier.unknown.arrivals.unminedShare": "indeterminate"
  },
  "asOf": 1797503017
}`,
      notes: [
        "One node's view, recorded since 9 December 2026: the wait is how long OUR node held a transaction, not how long since it was sent. It describes the window and predicts nothing about a next transaction.",
        "Percentiles and shares are of `transactions`, the mined ones we measured. `arrivals` counts every transaction first seen in the window, with those that left our mempool unmined.",
        "A block is covered only when we were watching as it arrived. The rest are left out and counted under `coverage` by reason: another block followed before our next poll (`tipNotSeen`), we were not watching, our index stored it late, or it has no arrival stamp.",
        "`unseen` transactions were mined before we listed them or never reached our node, so the true waits are slightly shorter than stated.",
        "Fee tiers are zatoshis per max(2, ZIP 317 logical actions). The actions of version 7 transactions are not measured yet; they are in `unknown`.",
        "A percentile or share needs 100 transactions, the 99th percentile 1,000; below that it is null with the reason `indeterminate`.",
        "`waitedOver` counts the measured, mined transactions that waited strictly longer than 60, 300, 600, 1,800 and 3,600 seconds, and states the longest wait. They are counts, so they stand at any sample size.",
      ],
      toolNotes: [
        "One node's view of mined txs, since 2026-12-09: not a prediction or fee advice. Quote `arrivals` for unmined ones; `coverage` says what is left out. v7 txs: fee tier `unknown`.",
      ],
    },
  ],
};
