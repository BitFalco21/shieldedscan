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
            "First UTC day, inclusive. Absent with `to`: the last 7 complete days; alone: when recording began.",
          example: "2026-12-10",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description:
            "UTC day the window ends BEFORE (exclusive). Absent with `from` given: today.",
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
      "2,189 of 24,192 blocks are not covered; their 3,322 transactions are in no wait below."
    ],
    "days": {
      "expected": 7,
      "computed": 7,
      "final": 7
    },
    "blocks": {
      "total": 24192,
      "covered": 22003,
      "uncovered": {
        "tipNotSeen": 776,
        "notWatching": 1370,
        "lateIndexing": 43,
        "noStamp": 0
      }
    },
    "transactions": {
      "total": 36562,
      "covered": 33240,
      "uncovered": {
        "tipNotSeen": 707,
        "notWatching": 2531,
        "lateIndexing": 84,
        "noStamp": 0
      },
      "measured": 32473,
      "unseen": 511,
      "censored": 256,
      "inconsistent": 0
    }
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/mempool"
  },
  "basis": "One node's view. A wait starts when this explorer's node accepted the transaction and ends at its recorder's first poll (every 3 s) with the block as the tip; it is of transactions that were mined, and \`arrivals\` counts what became of all those first seen in the window, as of when each day was last computed: one mined long after leaving our mempool stays in \`leftUnmined\`. Days are UTC by when our index stored the block. Only covered blocks count: watched for the 15 s before them, seen as the tip and indexed within 15 s; the others are counted under \`uncovered\` by reason. In a covered block a non-coinbase transaction is \`measured\`, \`unseen\` (mined before we listed it, or never sent to our node, so the true waits are slightly shorter), \`censored\` (it arrived while we were not watching) or \`inconsistent\` (its times contradict the block's). A transaction that left and came back keeps its first arrival. Percentiles are nearest-rank whole seconds. \`byFeeTier\` is the fee in zatoshis per max(2, ZIP 317 logical actions); \`unknown\` has no fee or no action count, as every version 7 transaction does for now.",
  "data": {
    "recordingSince": 1796822220,
    "window": {
      "from": "2026-12-10",
      "to": "2026-12-17",
      "toExclusive": true
    },
    "interval": "month",
    "totals": {
      "overall": {
        "transactions": 32473,
        "waitSeconds": {
          "p10": 9,
          "median": 33,
          "p90": 80,
          "p99": 144
        },
        "minedInNextBlock": {
          "pct": 65.1,
          "numerator": 21140,
          "denominator": 32473
        },
        "minedWithinTwoBlocks": {
          "pct": 88,
          "numerator": 28577,
          "denominator": 32473
        },
        "arrivals": {
          "seen": 33105,
          "leftUnmined": 118,
          "stillHeld": 0,
          "unminedShare": {
            "pct": 0.36,
            "numerator": 118,
            "denominator": 33105
          }
        }
      },
      "byFeeTier": {
        "under1000": {
          "transactions": 4,
          "waitSeconds": {
            "p10": null,
            "median": null,
            "p90": null,
            "p99": null
          },
          "minedInNextBlock": null,
          "minedWithinTwoBlocks": null,
          "arrivals": {
            "seen": 12,
            "leftUnmined": 8,
            "stillHeld": 0,
            "unminedShare": null
          }
        },
        "from1000To4999": {
          "transactions": 5900,
          "waitSeconds": {
            "p10": 10,
            "median": 33,
            "p90": 79,
            "p99": 146
          },
          "minedInNextBlock": {
            "pct": 65.1,
            "numerator": 3841,
            "denominator": 5900
          },
          "minedWithinTwoBlocks": {
            "pct": 88.2,
            "numerator": 5204,
            "denominator": 5900
          },
          "arrivals": {
            "seen": 6010,
            "leftUnmined": 21,
            "stillHeld": 0,
            "unminedShare": {
              "pct": 0.35,
              "numerator": 21,
              "denominator": 6010
            }
          }
        },
        "from5000": {
          "transactions": 26567,
          "waitSeconds": {
            "p10": 9,
            "median": 34,
            "p90": 81,
            "p99": 143
          },
          "minedInNextBlock": {
            "pct": 65.1,
            "numerator": 17296,
            "denominator": 26567
          },
          "minedWithinTwoBlocks": {
            "pct": 87.96,
            "numerator": 23368,
            "denominator": 26567
          },
          "arrivals": {
            "seen": 27079,
            "leftUnmined": 89,
            "stillHeld": 0,
            "unminedShare": {
              "pct": 0.33,
              "numerator": 89,
              "denominator": 27079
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
            "seen": 4,
            "leftUnmined": 0,
            "stillHeld": 0,
            "unminedShare": null
          }
        }
      },
      "byKind": {
        "transparent": {
          "transactions": 19102,
          "waitSeconds": {
            "p10": 9,
            "median": 33,
            "p90": 80,
            "p99": 142
          },
          "minedInNextBlock": {
            "pct": 65.1,
            "numerator": 12435,
            "denominator": 19102
          },
          "minedWithinTwoBlocks": {
            "pct": 88,
            "numerator": 16810,
            "denominator": 19102
          }
        },
        "mixed": {
          "transactions": 8214,
          "waitSeconds": {
            "p10": 9,
            "median": 34,
            "p90": 81,
            "p99": 146
          },
          "minedInNextBlock": {
            "pct": 65.1,
            "numerator": 5347,
            "denominator": 8214
          },
          "minedWithinTwoBlocks": {
            "pct": 88,
            "numerator": 7228,
            "denominator": 8214
          }
        },
        "fullyShielded": {
          "transactions": 5157,
          "waitSeconds": {
            "p10": 10,
            "median": 34,
            "p90": 80,
            "p99": 145
          },
          "minedInNextBlock": {
            "pct": 65.12,
            "numerator": 3358,
            "denominator": 5157
          },
          "minedWithinTwoBlocks": {
            "pct": 88.02,
            "numerator": 4539,
            "denominator": 5157
          }
        }
      }
    },
    "points": [
      {
        "periodStart": "2026-12-01",
        "overall": {
          "transactions": 32473,
          "waitSeconds": {
            "p10": 9,
            "median": 33,
            "p90": 80,
            "p99": 144
          },
          "minedInNextBlock": {
            "pct": 65.1,
            "numerator": 21140,
            "denominator": 32473
          },
          "minedWithinTwoBlocks": {
            "pct": 88,
            "numerator": 28577,
            "denominator": 32473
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
  "asOf": 1797508800
}`,
      notes: [
        "One node's view, recorded since 9 December 2026: the wait is how long OUR node held a transaction, not how long since it was sent. It describes the window and predicts nothing about a next transaction.",
        "Percentiles and shares are of `transactions`, the mined ones we measured. `arrivals` counts every transaction first seen in the window, with those that left our mempool unmined.",
        "A block is covered only when we were watching as it arrived. The rest are left out and counted under `coverage` by reason: another block followed before our next poll (`tipNotSeen`), we were not watching, our index stored it late, or it has no arrival stamp.",
        "`unseen` transactions were mined before we listed them or never reached our node, so the true waits are slightly shorter than stated.",
        "Fee tiers are zatoshis per max(2, ZIP 317 logical actions). The actions of version 7 transactions are not measured yet; they are in `unknown`.",
        "A percentile or share needs 100 transactions, the 99th percentile 1,000; below that it is null with the reason `indeterminate`.",
      ],
      toolNotes: [
        "One node's view of mined txs, since 2026-12-09: not a prediction or fee advice. Quote `arrivals` for unmined ones; `coverage` says what is left out. v7 txs: fee tier `unknown`.",
      ],
    },
  ],
};
