import type { ApiGroup } from "../types";
import { RANKING_PARAMS } from "../shared-params";
import { HISTORY_ENDPOINTS } from "./analytics-history";

export const ANALYTICS_GROUP: ApiGroup = {
  id: "analytics",
  label: "Analytics",
  endpoints: [
    {
      id: "monthly",
      method: "GET",
      path: "/v1/analytics/monthly",
      title: "A decade of chain history, monthly",
      description:
        "Every month since Zcash launched: transactions by privacy kind (coinbase excluded), each pool's closing balance at the month's top block, net pool flow, and both shielded shares — fully shielded and pool-touching — with their denominators.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "unix seconds",
          required: false,
          description: "Inclusive start.",
        },
        {
          name: "to",
          kind: "query",
          type: "unix seconds",
          required: false,
          description: "Inclusive end.",
        },
      ],
      exampleResponse: `{
  "interval": "month",
  "balanceBasis": "period-closing-at-top-height",
  "coinbase": "excluded",
  "range": { "from": 1477612800, "to": 1753747200 },
  "points": [
    {
      "periodStart": 1751328000,
      "topHeight": 3429381,
      "txs": { "transparent": 36000, "mixed": 14000, "shielded": 60000 },
      "balances": { "sprout": 2994923783, "sapling": 5900000000000,
                    "orchard": 36121002983561, "ironwood": 1700000000000 },
      "netFlowZat": 1820000000000,
      "fullyShieldedShare": { "pct": 54.55, "numerator": 60000, "denominator": 110000 },
      "poolTouchingShare": { "pct": 67.27, "numerator": 74000, "denominator": 110000 }
    }
  ],
  "asOf": 1753795200
}`,
      notes: [
        "Balances are the month's CLOSING values at its highest block — not an average and not a max; a pool can fall within a month, and `max()` overstates.",
      ],
      toolNotes: ["A balance is the month's close, never an average or a maximum."],
    },
    {
      id: "activity",
      method: "GET",
      path: "/v1/analytics/activity",
      title: "Transactions, blocks and fees over any window",
      description:
        "Any UTC window, totalled and optionally bucketed by day or month: transactions by privacy kind (coinbase excluded), the mixed ones split by which way value crossed, how many used each shielded pool, the fully-shielded share with its denominator, and fees with the number of blocks behind them.",
      params: [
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
          description: "Exclusive: to=2026-10-01 ends on 30 September.",
          example: "2026-10-01",
        },
        {
          name: "interval",
          kind: "query",
          type: "none | day | month",
          required: false,
          description: "Buckets beside the totals; `day` covers at most 366 days.",
          example: "month",
        },
        {
          name: "minZec",
          kind: "query",
          type: "ZEC decimal",
          required: false,
          description:
            "Adds `overFloor`: shielding and unshielding transactions moving at least this much ZEC.",
        },
        {
          name: "minFiat",
          kind: "query",
          type: "decimal",
          required: false,
          description:
            "The same floor in `currency`, each transaction valued at its own day's close.",
        },
        {
          name: "currency",
          kind: "query",
          type: "usd | eur | btc | …",
          required: false,
          description: "For `minFiat`. 28 fiat currencies plus btc; default usd.",
        },
        ...RANKING_PARAMS,
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-07-01",
    "to": "2026-10-01",
    "interval": "month",
    "minZec": null,
    "minFiat": null,
    "currency": "usd"
  },
  "window": {
    "from": "2026-07-01",
    "to": "2026-10-01",
    "toExclusive": true,
    "fromTimestamp": 1782864000,
    "toTimestamp": 1790812800,
    "fromHeight": 3396509,
    "toHeight": 3501995
  },
  "indexed": {
    "height": 3504789,
    "timestamp": 1791023562,
    "time": "2026-10-03T10:32:42Z"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "asOf": 1791023571,
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/analytics"
  },
  "data": {
    "interval": "month",
    "totals": {
      "blocks": 105487,
      "transactions": {
        "total": 604560,
        "byKind": {
          "transparent": 285888,
          "mixed": 173740,
          "fullyShielded": 144932
        },
        "mixedByDirection": {
          "shielding": 87804,
          "unshielding": 85908,
          "indeterminate": 28
        },
        "byPool": {
          "sprout": 83,
          "sapling": 25959,
          "orchard": 66773,
          "ironwood": 261199,
          "transparentOnly": 388674
        }
      },
      "fullyShieldedShare": {
        "pct": 23.97,
        "numerator": 144932,
        "denominator": 604560
      },
      "fees": {
        "feeZat": 21984748618,
        "feeZec": "219.84748618",
        "blocksCovered": 105487,
        "blocks": 105487
      }
    },
    "buckets": [
      {
        "periodStart": "2026-07-01",
        "blocks": 35551,
        "transactions": {
          "total": 101183,
          "byKind": {
            "transparent": 57896,
            "mixed": 30775,
            "fullyShielded": 12512
          },
          "mixedByDirection": {
            "shielding": 14752,
            "unshielding": 15998,
            "indeterminate": 25
          },
          "byPool": {
            "sprout": 30,
            "sapling": 6628,
            "orchard": 34295,
            "ironwood": 6278
          }
        },
        "fullyShieldedShare": {
          "pct": 12.37,
          "numerator": 12512,
          "denominator": 101183
        },
        "fees": {
          "feeZat": 5079266861,
          "feeZec": "50.79266861",
          "blocksCovered": 35551,
          "blocks": 35551
        }
      }
    ]
  },
  "unknowns": {}
}`,
      notes: [
        "`byKind` partitions `total`; `byPool` does NOT — one transaction can use two pools. `transparentOnly` is null with reason `unmeasured` for windows longer than about 200 days, which are counted from daily totals that cannot express it. A pool count is null with reason `unmeasured` where those daily totals do not reach yet, such as a bucket for a day not yet counted.",
        "`coverage.status` is `partial` when the window includes today's unfinished day, and `floor` when some blocks had no derivable fee total; `notes` say which.",
      ],
      toolNotes: [
        "`byKind` partitions `total`; `byPool` does NOT (a transaction can use two pools). A null `transparentOnly` (windows over ~200 days) or pool count is `unmeasured`.",
        "`coverage.status` is `partial` with today in the window, `floor` when some blocks lack a fee total.",
      ],
    },
    {
      id: "shielding-flow",
      method: "GET",
      path: "/v1/analytics/shielding-flow",
      title: "Value crossing each pool's boundary",
      description:
        "Per pool, value that entered from the transparent side (`shielded`), value that left to it (`unshielded`), the net, and miner rewards paid straight into the pool — over any window, by day or month. Transactions whose pools moved against each other are counted apart as `unattributed`, with a magnitude and never a direction.",
      params: [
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
          description: "Exclusive: to=2026-10-01 ends on 30 September.",
          example: "2026-10-01",
        },
        {
          name: "interval",
          kind: "query",
          type: "none | day | month",
          required: false,
          description: "Buckets beside the totals; `day` covers at most 366 days.",
          example: "month",
        },
        {
          name: "pool",
          kind: "query",
          type: "comma-separated pools",
          required: false,
          description: "Any of sprout, sapling, orchard, ironwood; default all four.",
          example: "ironwood",
        },
        {
          name: "basis",
          kind: "query",
          type: "pool | transaction",
          required: false,
          description:
            "Default pool. `transaction` counts each transaction once, by its net across all pools; not with `pool`.",
        },
        ...RANKING_PARAMS,
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-07-01",
    "to": "2026-10-01",
    "interval": "month",
    "pool": [
      "ironwood"
    ]
  },
  "window": {
    "from": "2026-07-01",
    "to": "2026-10-01",
    "toExclusive": true,
    "fromTimestamp": 1782864000,
    "toTimestamp": 1790812800,
    "fromHeight": 3396509,
    "toHeight": 3501995
  },
  "indexed": {
    "height": 3504790,
    "timestamp": 1791023565,
    "time": "2026-10-03T10:32:45Z"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "asOf": 1791023574,
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/shielded"
  },
  "data": {
    "interval": "month",
    "totals": {
      "pools": {
        "ironwood": {
          "shielded": {
            "txs": 67429,
            "amountZat": 139729401862474,
            "amountZec": "1397294.01862474"
          },
          "unshielded": {
            "txs": 62928,
            "amountZat": 69115274608038,
            "amountZec": "691152.74608038"
          },
          "netZat": 70614127254436,
          "netZec": "706141.27254436",
          "coinbase": {
            "txs": 2701,
            "amountZat": 338290090110,
            "amountZec": "3382.90090110"
          }
        }
      },
      "unattributed": {
        "txs": 121,
        "magnitudeZat": 432292316346,
        "magnitudeZec": "4322.92316346"
      }
    },
    "buckets": [
      {
        "periodStart": "2026-07-01",
        "pools": {
          "ironwood": {
            "shielded": {
              "txs": 1332,
              "amountZat": 5851973256247,
              "amountZec": "58519.73256247"
            },
            "unshielded": {
              "txs": 706,
              "amountZat": 1407596157631,
              "amountZec": "14075.96157631"
            },
            "netZat": 4444377098616,
            "netZec": "44443.77098616",
            "coinbase": {
              "txs": 0,
              "amountZat": 0,
              "amountZec": "0.00000000"
            }
          }
        },
        "unattributed": {
          "txs": 94,
          "magnitudeZat": 299874141075,
          "magnitudeZec": "2998.74141075"
        }
      }
    ]
  },
  "unknowns": {}
}`,
      notes: [
        "These counts are per pool, not per transaction: a transaction unshielding from two pools appears under both. Do not compare them with `/v1/analytics/activity`'s direction counts.",
        "Pool-to-pool movement is not here; use `/v1/analytics/migrations`.",
        "`basis=transaction` answers another shape: the totals and each bucket are `{daysCounted, shielded, unshielded, netZat, netZec}`. Each transaction's net change across all pools counts once, as one shielding or one unshielding, and both are gross totals of `{amountZat, amountZec}`. It is what the site's shielding-flow chart draws.",
        "On that basis `data.coveredThroughHeight` is the last block in the figures. `indexed.height` is the newest block indexed, which the daily totals trail by a little. An amount is null (`omitted`) where its zatoshi sum is past 2^53, too large for a JSON number to hold exactly; ask for a shorter window.",
        "On that basis a fully shielded transaction's fee counts as unshielded, because it leaves the pools, and coinbase is left out. A day whose blocks held only coinbase is a counted zero. A period with no day counted is null with its reason in `unknowns`, and a missing day makes `coverage.status` `floor`.",
      ],
      toolNotes: [
        "Per pool, a transaction using two pools counts under both: do not compare with analytics_activity's directions. Pool-to-pool is analytics_migrations. basis=transaction: gross totals; fully shielded fees count as unshielded.",
      ],
    },
    {
      id: "migrations",
      method: "GET",
      path: "/v1/analytics/migrations",
      title: "Pool-to-pool migrations",
      description:
        "Transactions with no transparent side in which exactly one pool gained and at least one lost, as a source → destination matrix over any window. The amount is the destination pool's own published balance change, valued at each day's close. Two or more losing pools are the source `multi`; the amount is never split between them.",
      params: [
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
          description: "Exclusive: to=2026-10-01 ends on 30 September.",
          example: "2026-10-01",
        },
        {
          name: "interval",
          kind: "query",
          type: "none | day | month",
          required: false,
          description: "Buckets beside the totals; `day` covers at most 366 days.",
        },
        {
          name: "source",
          kind: "query",
          type: "sprout | sapling | orchard | ironwood | multi",
          required: false,
          description: "Narrow to one source pool.",
        },
        {
          name: "destination",
          kind: "query",
          type: "sprout | sapling | orchard | ironwood",
          required: false,
          description: "Narrow to one destination pool.",
          example: "ironwood",
        },
        {
          name: "currency",
          kind: "query",
          type: "usd | eur | btc | …",
          required: false,
          description: "For `value`; default usd.",
        },
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-09-22",
    "to": "2026-09-29",
    "interval": "day",
    "source": null,
    "destination": "ironwood",
    "currency": "usd"
  },
  "window": {
    "from": "2026-09-22",
    "to": "2026-09-29",
    "toExclusive": true,
    "fromTimestamp": 1790035200,
    "toTimestamp": 1790640000,
    "fromHeight": 3491682,
    "toHeight": 3499717
  },
  "indexed": {
    "height": 3504790,
    "timestamp": 1791023565,
    "time": "2026-10-03T10:32:45Z"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "asOf": 1791023593,
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/charts/pool-migrations"
  },
  "data": {
    "interval": "day",
    "totals": [
      {
        "source": "orchard",
        "destination": "ironwood",
        "txs": 724,
        "amountZat": 1269426073998,
        "amountZec": "12694.26073998",
        "value": {
          "currency": "usd",
          "amount": "19611054.72",
          "pricedTxs": 724
        }
      },
      {
        "source": "sapling",
        "destination": "ironwood",
        "txs": 155,
        "amountZat": 115157217259,
        "amountZec": "1151.57217259",
        "value": {
          "currency": "usd",
          "amount": "1862031.16",
          "pricedTxs": 155
        }
      },
      {
        "source": "multi",
        "destination": "ironwood",
        "txs": 3,
        "amountZat": 271050000,
        "amountZec": "2.71050000",
        "value": {
          "currency": "usd",
          "amount": "4190.18",
          "pricedTxs": 3
        }
      }
    ],
    "buckets": [
      {
        "periodStart": "2026-09-22",
        "cells": [
          {
            "source": "orchard",
            "destination": "ironwood",
            "txs": 93,
            "amountZat": 92358614449,
            "amountZec": "923.58614449",
            "value": {
              "currency": "usd",
              "amount": "1503446.94",
              "pricedTxs": 93
            }
          },
          {
            "source": "sapling",
            "destination": "ironwood",
            "txs": 2,
            "amountZat": 100006860000,
            "amountZec": "1000.06860000",
            "value": {
              "currency": "usd",
              "amount": "1627947.85",
              "pricedTxs": 2
            }
          }
        ]
      },
      {
        "periodStart": "2026-09-23",
        "cells": [
          {
            "source": "orchard",
            "destination": "ironwood",
            "txs": 160,
            "amountZat": 737676564238,
            "amountZec": "7376.76564238",
            "value": {
              "currency": "usd",
              "amount": "11052647.94",
              "pricedTxs": 160
            }
          },
          {
            "source": "sapling",
            "destination": "ironwood",
            "txs": 60,
            "amountZat": 3016048419,
            "amountZec": "30.16048419",
            "value": {
              "currency": "usd",
              "amount": "45189.62",
              "pricedTxs": 60
            }
          }
        ]
      }
    ]
  },
  "unknowns": {}
}`,
      notes: [
        "With `interval=day` or `month`, `source` or `destination` is required. `interval=none` returns the full matrix.",
        'An empty `cells` list is a measured "none that period", not missing data. `value.amount` is null when no migration in the cell fell on a day with a known close.',
      ],
    },
    {
      id: "analytics-pools",
      method: "GET",
      path: "/v1/analytics/pools",
      title: "Each shielded pool's balance over time",
      description:
        "The closing balance of Sprout, Sapling, Orchard and Ironwood for every day or month since launch, each read at the period's highest block, plus their total. The transparent and lockbox pools are on /v1/supply.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First UTC day. Absent: the start of the series.",
          example: "2026-07-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "UTC day the window ends BEFORE. Absent: today.",
          example: "2026-10-01",
        },
        {
          name: "interval",
          kind: "query",
          type: "day | month",
          required: false,
          description: "Default month; `day` spans at most 366 days.",
        },
        ...RANKING_PARAMS,
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-07-01",
    "to": "2026-10-01",
    "interval": "month"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/shielded"
  },
  "basis": "closing balance of each shielded pool at the period's highest block; a level, not a flow — never sum points. The transparent and lockbox pools are at /v1/supply.",
  "data": {
    "interval": "month",
    "points": [
      {
        "periodStart": "2026-09-01",
        "closing": {
          "day": "2026-09-30",
          "height": 3501995
        },
        "pools": {
          "ironwood": {
            "zat": 406278757758551,
            "zec": "4062787.57758551"
          },
          "orchard": {
            "zat": 37887532318673,
            "zec": "378875.32318673"
          },
          "sapling": {
            "zat": 47871452970105,
            "zec": "478714.52970105"
          },
          "sprout": {
            "zat": 2231077535128,
            "zec": "22310.77535128"
          }
        },
        "totalShielded": {
          "zat": 494268820582457,
          "zec": "4942688.20582457"
        }
      }
    ]
  },
  "unknowns": {},
  "asOf": 1791043736
}`,
      notes: [
        "A balance is a level, not a flow: a month's point is its closing day, never a sum or an average of days. Never add points together.",
        "`closing.height` is the block each figure was read at, so any point can be checked against a node.",
      ],
      toolNotes: [
        "A balance is a level: never sum or average points. `closing.height` is the block read.",
      ],
    },
    {
      id: "analytics-pool-usage",
      method: "GET",
      path: "/v1/analytics/pool-usage",
      title: "How each shielded pool is used, and its anonymity set",
      description:
        "Per day or month and per pool: the transactions that used the pool, split by kind and by which way mixed ones crossed; the pool's own bundle counts (Sapling spends and outputs, Orchard and Ironwood actions, Sprout JoinSplits); and its note commitment tree at the period's close — every note ever created in the pool, which is the set a spend from it hides in.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First UTC day. Absent: the start of the series.",
          example: "2026-09-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "UTC day the window ends BEFORE. Absent: today.",
          example: "2026-09-02",
        },
        {
          name: "interval",
          kind: "query",
          type: "day | month",
          required: false,
          description: "Default month; `day` spans at most 366 days.",
        },
        {
          name: "pool",
          kind: "query",
          type: "comma-separated pools",
          required: false,
          description: "ironwood, orchard, sapling, sprout. Absent: all four.",
          example: "ironwood",
        },
        ...RANKING_PARAMS,
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-09-01",
    "to": "2026-09-02",
    "interval": "day",
    "pool": ["ironwood"]
  },
  "coverage": { "status": "complete", "notes": [] },
  "source": { "name": "ShieldedScan", "url": "https://shieldedscan.xyz/shielded" },
  "basis": "transactions that used each pool (carried a bundle in it), split by kind; a pool migration uses two pools and is counted in both, so pools do not sum. \`notes.atClose\` is the pool's note commitment tree size at the period's last block, as the node reports it: every note ever created in the pool, spent or not — the anonymity set a spend from it hides in. Sprout's is not reported.",
  "data": {
    "interval": "day",
    "totals": {
      "ironwood": {
        "transactions": {
          "total": 1921,
          "fullyShielded": 590,
          "mixed": 1303,
          "coinbase": 28,
          "mixedByDirection": { "shielding": 542, "unshielding": 761, "indeterminate": 0 }
        },
        "bundle": { "actions": 4312 },
        "notes": { "atClose": 133403, "created": 4312, "closeDay": "2026-09-01", "closeHeight": 3468735 }
      }
    },
    "points": [
      {
        "periodStart": "2026-09-01",
        "pools": {
          "ironwood": {
            "transactions": {
              "total": 1921,
              "fullyShielded": 590,
              "mixed": 1303,
              "coinbase": 28,
              "mixedByDirection": { "shielding": 542, "unshielding": 761, "indeterminate": 0 }
            },
            "bundle": { "actions": 4312 },
            "notes": {
              "atClose": 133403,
              "created": 4312,
              "closeDay": "2026-09-01",
              "closeHeight": 3468735
            }
          }
        }
      }
    ]
  },
  "unknowns": {},
  "asOf": 1791150000
}`,
      notes: [
        "Kinds partition `transactions.total`: fully shielded, mixed and coinbase (a ZIP-213 coinbase paying into the pool). A migration uses two pools, so pools do not add up to the chain's total.",
        "`notes.created` is the change in the tree size from the previous period's close. It equals the period's Orchard or Ironwood actions, or Sapling outputs — two independent counts — except where miner timestamps run backwards across midnight, which moves a note between days: two Sapling days so far, by one note each.",
        "The node reports no Sprout tree size, so Sprout's `notes` are null with reason `unmeasured`.",
      ],
      toolNotes: [
        "Kinds partition `transactions.total`; pools do not add up (a migration uses two). `notes.created` is the tree's growth over the period. Sprout's `notes` are null (`unmeasured`).",
      ],
    },
    {
      id: "analytics-transparent",
      method: "GET",
      path: "/v1/analytics/transparent",
      title: "Transparent volume and active addresses",
      description:
        "Per day or month: ZEC paid to and spent from transparent outputs, by kind, and the exact count of distinct transparent addresses that sent or received; also over the trailing 7, 30 and 90 days.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First UTC day. Absent: the start of the series.",
          example: "2026-09-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "UTC day the window ends BEFORE. Absent: today.",
          example: "2026-10-01",
        },
        {
          name: "interval",
          kind: "query",
          type: "day | month",
          required: false,
          description: "Default month; `day` spans at most 366 days.",
        },
        ...RANKING_PARAMS,
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-09-01",
    "to": "2026-10-01",
    "interval": "month"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/api-docs#analytics-transparent"
  },
  "basis": "every transparent input and output this explorer indexes, per UTC day by block time. \`outputs.value\` is the ZEC the period's non-coinbase transactions paid to transparent outputs, split by the transaction's kind: \`transparent\` (no shielded side) and \`mixed\` (crossing the shielded boundary). It includes change returned to the sender — which output paid whom is not recorded on the chain — so it bounds the value that changed hands from above and is not ZEC sent. \`inputs.value\` is the ZEC transparent inputs spent. Coinbase outputs are issuance and fees (see the miners endpoint), not volume. \`addresses\` counts distinct transparent addresses that sent (an input) or received (an output, coinbase included), exactly, over a whole UTC day, a whole calendar month, or the trailing 7, 30 and 90 complete days. A distinct count does not add across periods, so it is stated only for a span it was counted over: a total carries one only when the window is exactly one of those spans. An output naming no single address (a bare key, multisig, OP_RETURN) is volume and no address. Shielded activity has no address and is in no figure here.",
  "data": {
    "interval": "month",
    "totals": {
      "days": 30,
      "outputs": {
        "count": 462655,
        "unaddressed": 18616,
        "value": {
          "transparent": {
            "zat": 3659922414688057,
            "zec": "36599224.14688057"
          },
          "mixed": {
            "zat": 1011264261063012,
            "zec": "10112642.61063012"
          },
          "total": {
            "zat": 4671186675751069,
            "zec": "46711866.75751069"
          }
        }
      },
      "inputs": {
        "count": 681194,
        "unresolved": 0,
        "value": {
          "transparent": {
            "zat": 3659928709535127,
            "zec": "36599287.09535127"
          },
          "mixed": {
            "zat": 1019411616492634,
            "zec": "10194116.16492634"
          },
          "total": {
            "zat": 4679340326027761,
            "zec": "46793403.26027761"
          }
        }
      },
      "addresses": {
        "active": 154232,
        "sending": 134194,
        "receiving": 136333
      }
    },
    "points": [
      {
        "periodStart": "2026-09-01",
        "days": 30,
        "outputs": {
          "count": 462655,
          "unaddressed": 18616,
          "value": {
            "transparent": {
              "zat": 3659922414688057,
              "zec": "36599224.14688057"
            },
            "mixed": {
              "zat": 1011264261063012,
              "zec": "10112642.61063012"
            },
            "total": {
              "zat": 4671186675751069,
              "zec": "46711866.75751069"
            }
          }
        },
        "inputs": {
          "count": 681194,
          "unresolved": 0,
          "value": {
            "transparent": {
              "zat": 3659928709535127,
              "zec": "36599287.09535127"
            },
            "mixed": {
              "zat": 1019411616492634,
              "zec": "10194116.16492634"
            },
            "total": {
              "zat": 4679340326027761,
              "zec": "46793403.26027761"
            }
          }
        },
        "addresses": {
          "active": 154232,
          "sending": 134194,
          "receiving": 136333
        }
      }
    ],
    "trailing": [
      {
        "days": 7,
        "from": "2026-09-28",
        "through": "2026-10-04",
        "addresses": {
          "active": 33042,
          "sending": 26517,
          "receiving": 28142
        }
      },
      {
        "days": 30,
        "from": "2026-09-05",
        "through": "2026-10-04",
        "addresses": {
          "active": 148144,
          "sending": 128255,
          "receiving": 130660
        }
      },
      {
        "days": 90,
        "from": "2026-07-07",
        "through": "2026-10-04",
        "addresses": {
          "active": 260062,
          "sending": 232493,
          "receiving": 222940
        }
      }
    ]
  },
  "unknowns": {},
  "asOf": 1791207007
}`,
      notes: [
        "`outputs.value` includes change returned to the sender: which output paid whom is not recorded on the chain, so it bounds the value that changed hands from above and is never ZEC sent. Coinbase outputs are issuance, not volume (see /v1/analytics/miners).",
        "A distinct count never adds across periods: an address active on two days is one address in their month. So `addresses` is stated for a day, a whole calendar month and the trailing windows; a month the window cuts, and a total over any other span, carry none, with the reason in `unknowns`.",
        "Shielded activity has no address and is in no figure here. An output naming no single address (a bare public key, multisig, OP_RETURN) is volume and no address.",
      ],
      toolNotes: [
        "outputs.value includes change, so it bounds value that changed hands from above. Coinbase is not volume.",
        "addresses are exact for a day, a whole month or data.trailing (7/30/90 days); distinct counts never add, so other spans have none.",
      ],
    },
    {
      id: "analytics-coin-age",
      method: "GET",
      path: "/v1/analytics/coin-age",
      title: "Transparent coin age",
      description:
        "Transparent ZEC by how long it has sat unspent, under a week to 5+ years, at each month's end and the newest block.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First month-end day, inclusive. Absent: October 2016.",
          example: "2025-10-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "Day the month-ends stop BEFORE (exclusive). `latest` is always included.",
          example: "2025-11-01",
        },
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-10-01",
    "to": "2026-11-01"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/api-docs#analytics-coin-age"
  },
  "basis": "every transparent output this explorer indexes, by the UTC day of the block that created it and whether a block had spent it by the end of the day measured. A block's day is the latest header day at or below its height, so each day ends at one height (\`height\`) and the bands at a point add up to the node's transparent pool at that height, to the zatoshi. Bands are calendar spans back from the day measured: \`1m3m\` is created after the same date three months earlier and on or before the same date one month earlier. An address is not a holder: one wallet moving coins between its own addresses resets their age. \`outputs\` includes unspendable zero-value OP_RETURN outputs, which are never spent and so end in the oldest band; value is unaffected.",
  "data": {
    "bands": [
      {
        "key": "lt1w",
        "label": "< 1 week"
      },
      {
        "key": "1w1m",
        "label": "1 week – 1 month"
      },
      {
        "key": "1m3m",
        "label": "1–3 months"
      },
      {
        "key": "3m6m",
        "label": "3–6 months"
      },
      {
        "key": "6m1y",
        "label": "6 months – 1 year"
      },
      {
        "key": "1y2y",
        "label": "1–2 years"
      },
      {
        "key": "2y3y",
        "label": "2–3 years"
      },
      {
        "key": "3y5y",
        "label": "3–5 years"
      },
      {
        "key": "5y",
        "label": "5 years or more"
      }
    ],
    "monthEnds": [
      {
        "asOf": "2026-10-31",
        "height": 3537546,
        "total": {
          "zat": 1197388475267494,
          "zec": "11973884.75267494"
        },
        "bands": [
          {
            "key": "lt1w",
            "value": {
              "zat": 168812694777479,
              "zec": "1688126.94777479"
            },
            "outputs": 26740,
            "share": {
              "pct": 14.1,
              "numerator": 168812694777479,
              "denominator": 1197388475267494
            }
          },
          {
            "key": "1w1m",
            "value": {
              "zat": 112033750745129,
              "zec": "1120337.50745129"
            },
            "outputs": 42862,
            "share": {
              "pct": 9.36,
              "numerator": 112033750745129,
              "denominator": 1197388475267494
            }
          },
          {
            "key": "1m3m",
            "value": {
              "zat": 198687379324724,
              "zec": "1986873.79324724"
            },
            "outputs": 99847,
            "share": {
              "pct": 16.59,
              "numerator": 198687379324724,
              "denominator": 1197388475267494
            }
          },
          {
            "key": "3m6m",
            "value": {
              "zat": 208380758662469,
              "zec": "2083807.58662469"
            },
            "outputs": 85653,
            "share": {
              "pct": 17.4,
              "numerator": 208380758662469,
              "denominator": 1197388475267494
            }
          },
          {
            "key": "6m1y",
            "value": {
              "zat": 262957986865682,
              "zec": "2629579.86865682"
            },
            "outputs": 302617,
            "share": {
              "pct": 21.96,
              "numerator": 262957986865682,
              "denominator": 1197388475267494
            }
          },
          {
            "key": "1y2y",
            "value": {
              "zat": 67269969255987,
              "zec": "672699.69255987"
            },
            "outputs": 250128,
            "share": {
              "pct": 5.62,
              "numerator": 67269969255987,
              "denominator": 1197388475267494
            }
          },
          {
            "key": "2y3y",
            "value": {
              "zat": 28875264855810,
              "zec": "288752.64855810"
            },
            "outputs": 9013925,
            "share": {
              "pct": 2.41,
              "numerator": 28875264855810,
              "denominator": 1197388475267494
            }
          },
          {
            "key": "3y5y",
            "value": {
              "zat": 45641158543256,
              "zec": "456411.58543256"
            },
            "outputs": 8042831,
            "share": {
              "pct": 3.81,
              "numerator": 45641158543256,
              "denominator": 1197388475267494
            }
          },
          {
            "key": "5y",
            "value": {
              "zat": 104729512236958,
              "zec": "1047295.12236958"
            },
            "outputs": 9422784,
            "share": {
              "pct": 8.75,
              "numerator": 104729512236958,
              "denominator": 1197388475267494
            }
          }
        ]
      }
    ],
    "latest": {
      "asOf": "2026-11-08",
      "height": 3550353,
      "total": {
        "zat": 1196847986636360,
        "zec": "11968479.86636360"
      },
      "bands": [
        {
          "key": "lt1w",
          "value": {
            "zat": 180245129004066,
            "zec": "1802451.29004066"
          },
          "outputs": 34014,
          "share": {
            "pct": 15.06,
            "numerator": 180245129004066,
            "denominator": 1196847986636360
          }
        },
        {
          "key": "1w1m",
          "value": {
            "zat": 170287989769756,
            "zec": "1702879.89769756"
          },
          "outputs": 48279,
          "share": {
            "pct": 14.23,
            "numerator": 170287989769756,
            "denominator": 1196847986636360
          }
        },
        {
          "key": "1m3m",
          "value": {
            "zat": 181795278228178,
            "zec": "1817952.78228178"
          },
          "outputs": 106181,
          "share": {
            "pct": 15.19,
            "numerator": 181795278228178,
            "denominator": 1196847986636360
          }
        },
        {
          "key": "3m6m",
          "value": {
            "zat": 171139433718450,
            "zec": "1711394.33718450"
          },
          "outputs": 77766,
          "share": {
            "pct": 14.3,
            "numerator": 171139433718450,
            "denominator": 1196847986636360
          }
        },
        {
          "key": "6m1y",
          "value": {
            "zat": 211375516042524,
            "zec": "2113755.16042524"
          },
          "outputs": 305509,
          "share": {
            "pct": 17.66,
            "numerator": 211375516042524,
            "denominator": 1196847986636360
          }
        },
        {
          "key": "1y2y",
          "value": {
            "zat": 102227695109512,
            "zec": "1022276.95109512"
          },
          "outputs": 88190,
          "share": {
            "pct": 8.54,
            "numerator": 102227695109512,
            "denominator": 1196847986636360
          }
        },
        {
          "key": "2y3y",
          "value": {
            "zat": 29648808761021,
            "zec": "296488.08761021"
          },
          "outputs": 8727648,
          "share": {
            "pct": 2.48,
            "numerator": 29648808761021,
            "denominator": 1196847986636360
          }
        },
        {
          "key": "3y5y",
          "value": {
            "zat": 45241568177372,
            "zec": "452415.68177372"
          },
          "outputs": 8400907,
          "share": {
            "pct": 3.78,
            "numerator": 45241568177372,
            "denominator": 1196847986636360
          }
        },
        {
          "key": "5y",
          "value": {
            "zat": 104886567825481,
            "zec": "1048865.67825481"
          },
          "outputs": 9480947,
          "share": {
            "pct": 8.76,
            "numerator": 104886567825481,
            "denominator": 1196847986636360
          }
        }
      ]
    }
  },
  "unknowns": {},
  "asOf": 1794259200
}`,
      notes: [
        "A block's day is the latest UTC header day at or below its height, so each day ends at one height even where miner timestamps run backwards across midnight. `height` is that closing block, and the bands sum to the node's transparent pool there, to the zatoshi.",
        "Bands are calendar spans back from the day measured: `1m3m` is created after the same date three months earlier and on or before the same date one month earlier. `latest` is measured mid-day, at the newest block at least 100 blocks below the tip.",
        "An address is not a holder: one wallet moving coins between its own addresses makes them young again, so old bands count coins left alone, not owners who held.",
      ],
      toolNotes: ["Bands sum to the transparent pool at `height`; a self-transfer resets age."],
    },
    {
      id: "analytics-coin-age-spent",
      method: "GET",
      path: "/v1/analytics/coin-age/spent",
      title: "Old transparent coins spent",
      description:
        "Transparent ZEC 1+ year old when spent, by age and day or month; ZEC unspent 1+ year.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First UTC day. Absent: October 2016.",
          example: "2026-10-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "Day the window ends BEFORE. Absent: through the last counted day.",
          example: "2026-11-01",
        },
        {
          name: "interval",
          kind: "query",
          type: "day | month",
          required: false,
          description: "Default month; day: at most 366 days.",
        },
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-10-01",
    "to": "2026-11-01",
    "interval": "month"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/api-docs#analytics-coin-age-spent"
  },
  "basis": "every transparent output this explorer indexes that a block spent at least a year after the block that created it, by the coin-age chart's calendar bands measured on the day it was spent (\`1y2y\` is created after the same date two years before and on or before the same date one year before). A block's day is the latest header day at or below its height. The whole output counts, even when most of it returns as change. An address is not a holder: one wallet moving its own coins, an exchange's included, spends them. \`unspentOverOneYear\` is read at the coin-age table's newest block, not at the window's end, and its share is of all unspent transparent ZEC, not of the supply.",
  "data": {
    "interval": "month",
    "bands": [
      {
        "key": "1y2y",
        "label": "1–2 years"
      },
      {
        "key": "2y3y",
        "label": "2–3 years"
      },
      {
        "key": "3y5y",
        "label": "3–5 years"
      },
      {
        "key": "5y",
        "label": "5 years or more"
      }
    ],
    "counted": {
      "from": "2026-10-01",
      "to": "2026-10-31"
    },
    "totals": {
      "value": {
        "zat": 7607874976415,
        "zec": "76078.74976415"
      },
      "outputs": 79435,
      "bands": [
        {
          "key": "1y2y",
          "value": {
            "zat": 2950569964639,
            "zec": "29505.69964639"
          },
          "outputs": 2492
        },
        {
          "key": "2y3y",
          "value": {
            "zat": 819165212205,
            "zec": "8191.65212205"
          },
          "outputs": 8144
        },
        {
          "key": "3y5y",
          "value": {
            "zat": 1914615591136,
            "zec": "19146.15591136"
          },
          "outputs": 31093
        },
        {
          "key": "5y",
          "value": {
            "zat": 1923524208435,
            "zec": "19235.24208435"
          },
          "outputs": 37706
        }
      ]
    },
    "points": [
      {
        "periodStart": "2026-10-01",
        "value": {
          "zat": 7607874976415,
          "zec": "76078.74976415"
        },
        "outputs": 79435,
        "bands": [
          {
            "key": "1y2y",
            "value": {
              "zat": 2950569964639,
              "zec": "29505.69964639"
            },
            "outputs": 2492
          },
          {
            "key": "2y3y",
            "value": {
              "zat": 819165212205,
              "zec": "8191.65212205"
            },
            "outputs": 8144
          },
          {
            "key": "3y5y",
            "value": {
              "zat": 1914615591136,
              "zec": "19146.15591136"
            },
            "outputs": 31093
          },
          {
            "key": "5y",
            "value": {
              "zat": 1923524208435,
              "zec": "19235.24208435"
            },
            "outputs": 37706
          }
        ]
      }
    ],
    "unspentOverOneYear": {
      "asOf": "2026-11-30",
      "height": 3627587,
      "value": {
        "zat": 318586157913112,
        "zec": "3185861.57913112"
      },
      "share": {
        "pct": 26.29,
        "numerator": 318586157913112,
        "denominator": 1211983850559135
      },
      "bands": [
        {
          "key": "1y2y",
          "value": {
            "zat": 140098723518904,
            "zec": "1400987.23518904"
          }
        },
        {
          "key": "2y3y",
          "value": {
            "zat": 29755087214624,
            "zec": "297550.87214624"
          }
        },
        {
          "key": "3y5y",
          "value": {
            "zat": 44179415786212,
            "zec": "441794.15786212"
          }
        },
        {
          "key": "5y",
          "value": {
            "zat": 104552931393372,
            "zec": "1045529.31393372"
          }
        }
      ]
    }
  },
  "unknowns": {},
  "asOf": 1796036400
}`,
      notes: [
        "A coin is a transparent output, and its age is measured with the coin-age bands on the day a block spent it. The whole output counts, even when most of it returns to the sender as change.",
        "A day counts once the coin-age table has moved past it; `counted` names the days a window covers. A month the window cuts carries `from` or `through`.",
        "An address is not a holder: an exchange or anyone else moving its own old coins between its own addresses spends them. Spent is not sold.",
        "`unspentOverOneYear` is read at the coin-age table's newest block, whatever the window, with every unspent transparent output as its denominator.",
      ],
      toolNotes: ["Spent is not sold; share is of transparent ZEC."],
    },
    {
      id: "analytics-network",
      method: "GET",
      path: "/v1/analytics/network",
      title: "Difficulty and block size over time",
      description:
        "Average mining difficulty and average block size per day or month, with the number of blocks behind each.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First UTC day. Absent: the start of the series.",
          example: "2026-07-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "UTC day the window ends BEFORE. Absent: today.",
          example: "2026-10-01",
        },
        {
          name: "interval",
          kind: "query",
          type: "day | month",
          required: false,
          description: "Default month; `day` spans at most 366 days.",
        },
        ...RANKING_PARAMS,
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-07-01",
    "to": "2026-10-01",
    "interval": "month"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/charts/difficulty"
  },
  "basis": "averages weighted by block, so a month's figure equals the mean over every block in it",
  "data": {
    "interval": "month",
    "points": [
      {
        "periodStart": "2026-08-01",
        "blocks": 35531,
        "avgDifficulty": 225208862.34,
        "avgBlockBytes": 34511
      },
      {
        "periodStart": "2026-09-01",
        "blocks": 34405,
        "avgDifficulty": 253360428.64,
        "avgBlockBytes": 74874
      }
    ]
  },
  "unknowns": {},
  "asOf": 1791043736
}`,
      notes: [
        "Averages are weighted by block, so a month's figure equals the mean over every block in it rather than a mean of daily means.",
        "A period with no measured value is `null` with reason `unmeasured`, never 0.",
      ],
      toolNotes: ["Averages weighted by block. A null is `unmeasured`, never 0."],
    },
    {
      id: "analytics-miners",
      method: "GET",
      path: "/v1/analytics/miners",
      title: "Who mined a window, by payout address",
      description:
        "Blocks, share, reward and fees per payout address over any window of UTC days, all of history by default, the share of the top one, three and ten addresses, and the blocks no address can be named for.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First UTC day. Absent: the chain's first day.",
          example: "2026-09-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "UTC day the window ends BEFORE. Absent: through today.",
          example: "2026-10-01",
        },
        {
          name: "limit",
          kind: "query",
          type: "integer",
          required: false,
          description:
            "How many addresses to list, largest first: 1 to 100, default 25. The rest are folded into `rest`.",
          example: "3",
        },
      ],
      exampleResponse: `{
  "query": { "from": "2026-09-01", "to": "2026-10-01", "limit": 3 },
  "coverage": { "status": "complete", "notes": [] },
  "source": { "name": "ShieldedScan", "url": "https://shieldedscan.xyz/miners" },
  "basis": "blocks grouped by the payout address of each coinbase's largest output, which is the miner by consensus once the NU6.1 lockbox disbursement is set aside. Two addresses are never merged, so an operator paid at several addresses appears as several and every share and concentration figure is a lower bound for any operator. Shares are of every block in the window. reward is everything the miner's coinbase outputs paid it, its fees included; fees is that included part — never add the two. coinbaseTag is text the miner wrote into its block and identifies nobody verifiably. A shielded coinbase (ZIP 213) has no payout address, and some miners until 2018 paid a bare public key, which has no address form; both are counted apart.",
  "data": {
    "fromHeight": 3467591,
    "toHeight": 3501995,
    "blocks": 34405,
    "byKind": {
      "transparent": {
        "blocks": 32842,
        "addresses": 28,
        "share": { "pct": 95.46, "numerator": 32842, "denominator": 34405 }
      },
      "shieldedCoinbase": {
        "blocks": 1563,
        "share": { "pct": 4.54, "numerator": 1563, "denominator": 34405 }
      },
      "noAddress": { "blocks": 0, "share": { "pct": 0, "numerator": 0, "denominator": 34405 } },
      "unrecorded": { "blocks": 0, "share": { "pct": 0, "numerator": 0, "denominator": 34405 } }
    },
    "concentration": {
      "top1": { "pct": 29.87, "numerator": 10277, "denominator": 34405 },
      "top3": { "pct": 59.59, "numerator": 20503, "denominator": 34405 },
      "top10": { "pct": 93.85, "numerator": 32288, "denominator": 34405 }
    },
    "miners": [
      {
        "rank": 1,
        "address": "t1MKn34KBa8Xh4g8qU8psibBXvURafphVn7",
        "blocks": 10277,
        "share": { "pct": 29.87, "numerator": 10277, "denominator": 34405 },
        "reward": { "zat": 1287376194246, "zec": "12873.76194246" },
        "fees": { "zat": 2751194246, "zec": "27.51194246" },
        "firstHeight": 3467593,
        "lastHeight": 3501994,
        "newestBlock": { "height": 3501994, "coinbaseTag": "🌸" }
      },
      {
        "rank": 2,
        "address": "t1PEp2GJLSdhDfCKqc2J211WKDUS1NfoQNy",
        "blocks": 5368,
        "share": { "pct": 15.6, "numerator": 5368, "denominator": 34405 },
        "reward": { "zat": 672921562078, "zec": "6729.21562078" },
        "fees": { "zat": 1921562078, "zec": "19.21562078" },
        "firstHeight": 3467605,
        "lastHeight": 3501990,
        "newestBlock": { "height": 3501990, "coinbaseTag": "🌸Mined by zhou106660378H\\\\ ȑ%" }
      },
      {
        "rank": 3,
        "address": "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP",
        "blocks": 4858,
        "share": { "pct": 14.12, "numerator": 4858, "denominator": 34405 },
        "reward": { "zat": 608850277380, "zec": "6088.50277380" },
        "fees": { "zat": 1600277380, "zec": "16.00277380" },
        "firstHeight": 3467596,
        "lastHeight": 3501991,
        "newestBlock": { "height": 3501991, "coinbaseTag": "🦓\\ue83djFoundry Zcash Pool #PrivacyMatters" }
      }
    ],
    "rest": {
      "addresses": 25,
      "blocks": 12339,
      "share": { "pct": 35.86, "numerator": 12339, "denominator": 34405 }
    }
  },
  "unknowns": {},
  "asOf": 1791200000
}`,
      notes: [
        "A payout address is not an operator: one pool can pay to several addresses, so every share and concentration figure is a lower bound. No operator is named; each row carries the coinbase tag of its newest block, as the miner wrote it.",
        "`reward` is everything the miner's coinbase outputs paid it, fees included; `fees` is the part of it that came from fees. Never add the two.",
        "`coinbaseTag` is text the miner wrote into its block. It can say anything, including another pool's name, and proves nothing about who mined.",
        "`noAddress` counts blocks whose miner was paid to a bare public key, which some miners used until 2018 — most blocks of the first two weeks; it has no address form, so those blocks are counted but not grouped.",
      ],
      toolNotes: [
        "By payout address, never named: shares are lower bounds. reward includes fees. coinbaseTag proves nothing.",
      ],
    },
    {
      id: "analytics-fees",
      method: "GET",
      path: "/v1/analytics/fees",
      title: "What a transaction costs, by privacy kind",
      description:
        "Median and quartile fees by kind (transparent, mixed, fully shielded) per day or month, and each kind's trailing-90-day distribution with its mean and sample size. Also all fees paid in the last 24 hours (`last24h`).",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First UTC day. Absent: the start of the series.",
          example: "2026-07-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "UTC day the window ends BEFORE. Absent: today.",
          example: "2026-10-01",
        },
        {
          name: "interval",
          kind: "query",
          type: "day | month",
          required: false,
          description: "Default month; `day` spans at most 366 days.",
        },
        ...RANKING_PARAMS,
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-07-01",
    "to": "2026-10-01",
    "interval": "month"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/analytics"
  },
  "basis": "fee paid per transaction, coinbase excluded; percentiles are computed over the period's own transactions and must never be averaged across periods",
  "data": {
    "interval": "month",
    "last24h": {
      "zat": 263365908,
      "zec": "2.63365908",
      "blocksCovered": 3448,
      "blocksTotal": 3448,
      "asOf": 1798629305
    },
    "trailing": {
      "days": 90,
      "byKind": {
        "transparent": {
          "median": {
            "zat": 20000,
            "zec": "0.00020000"
          },
          "p25": {
            "zat": 10000,
            "zec": "0.00010000"
          },
          "p75": {
            "zat": 28644,
            "zec": "0.00028644"
          },
          "mean": {
            "zat": 47169,
            "zec": "0.00047169"
          },
          "txs": 286316
        },
        "mixed": {
          "median": {
            "zat": 15000,
            "zec": "0.00015000"
          },
          "p25": {
            "zat": 15000,
            "zec": "0.00015000"
          },
          "p75": {
            "zat": 20000,
            "zec": "0.00020000"
          },
          "mean": {
            "zat": 29297,
            "zec": "0.00029297"
          },
          "txs": 174500
        },
        "fullyShielded": {
          "median": {
            "zat": 15000,
            "zec": "0.00015000"
          },
          "p25": {
            "zat": 10000,
            "zec": "0.00010000"
          },
          "p75": {
            "zat": 20000,
            "zec": "0.00020000"
          },
          "mean": {
            "zat": 23068,
            "zec": "0.00023068"
          },
          "txs": 145802
        }
      }
    },
    "points": [
      {
        "periodStart": "2026-09-01",
        "byKind": {
          "transparent": {
            "median": {
              "zat": 17000,
              "zec": "0.00017000"
            },
            "p25": {
              "zat": 10000,
              "zec": "0.00010000"
            },
            "p75": {
              "zat": 25000,
              "zec": "0.00025000"
            },
            "txs": 153325
          },
          "mixed": {
            "median": {
              "zat": 15000,
              "zec": "0.00015000"
            },
            "p25": {
              "zat": 15000,
              "zec": "0.00015000"
            },
            "p75": {
              "zat": 20000,
              "zec": "0.00020000"
            },
            "txs": 107810
          },
          "fullyShielded": {
            "median": {
              "zat": 10000,
              "zec": "0.00010000"
            },
            "p25": {
              "zat": 10000,
              "zec": "0.00010000"
            },
            "p75": {
              "zat": 20000,
              "zec": "0.00020000"
            },
            "txs": 102027
          }
        }
      }
    ]
  },
  "unknowns": {},
  "asOf": 1798629310
}`,
      notes: [
        "Percentiles are computed over each period's own transactions and must never be averaged across periods: a monthly median is not the median of daily medians.",
        "A kind with no fee-paying transaction in a period is `null` with reason `nonexistent`. Coinbase transactions pay no fee and are excluded.",
        "`last24h` adds up every fee in the blocks of the 24 hours before its own `asOf`, whatever window was asked for. Where `blocksCovered` is under `blocksTotal` some blocks have no fee total yet, so the sum is a lower bound. It is null (`unmeasured`) when no block is covered or it could not be read.",
      ],
      toolNotes: [
        "Never average percentiles across periods. Coinbase excluded. `last24h`: a lower bound while blocksCovered < blocksTotal.",
      ],
    },
    {
      id: "analytics-fee-convention",
      method: "GET",
      path: "/v1/analytics/fee-convention",
      title: "Fees against ZIP 317's convention",
      description:
        "Transactions paying exactly 5,000 zat × max(2, logical actions), less or more, by day or month and kind, mixed by direction; also 1,000, ZIP 317's fee from block 3,590,000, and 400.",
      params: [
        {
          name: "from",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "First UTC day. Absent: the start of the series.",
          example: "2026-11-01",
        },
        {
          name: "to",
          kind: "query",
          type: "YYYY-MM-DD",
          required: false,
          description: "UTC day the window ends BEFORE. Absent: today.",
          example: "2026-12-01",
        },
        {
          name: "interval",
          kind: "query",
          type: "day | month",
          required: false,
          description: "Default month; `day` spans at most 366 days.",
        },
        {
          name: "kind",
          kind: "query",
          type: "transparent | mixed | fully-shielded",
          required: false,
          description: "One kind; absent: all three.",
          example: "transparent",
        },
        ...RANKING_PARAMS,
      ],
      exampleResponse: `{
  "query": {
    "from": "2026-11-01",
    "to": "2026-12-01",
    "interval": "month",
    "kind": "transparent"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/charts/fee-convention"
  },
  "basis": "The fee each confirmed non-coinbase transaction paid, against 5,000 zat × max(2, logical actions) at every height. That was ZIP 317's conventional fee before block 3,590,000; it is 1,000 per action since. Logical actions come from the indexed transaction, or from the node's bytes for the transactions the index cannot split. ZIP 317 is a wallet convention, not consensus: below it is not invalid. Shares are over measured transactions; buckets partition them.",
  "caveats": [
    "Before ZIP 317 wallets (zcashd 5.5.0, 2023), fees followed ZIP 313's flat 1,000 zat and older defaults of 10,000; those fall into these buckets by coincidence, so a pre-2023 share at the convention is not evidence of following ZIP 317.",
    "ZIP 317's fee is 1,000 zat per action from block 3,590,000 (ZIP 2009); a fee at 1,000 per action before that block is not evidence of following it. \`atConvention\`, \`belowConvention\` and \`aboveConvention\` compare with 5,000 throughout: from that block on, \`atZip2009\` is the share that paid the fee in force.",
    "Transparent inputs count 150 bytes per action, as ZIP 317 says for blocks before 3,685,000 (NU8). Later blocks, where it says 160, are not measured yet."
  ],
  "thresholds": {
    "convention": {
      "perActionZat": 5000,
      "status": "ZIP 317 Revisions 0–1, before block 3,590,000"
    },
    "zip2009": {
      "perActionZat": 1000,
      "status": "ZIP 317 Revision 2 (ZIP 2009), in force from block 3,590,000"
    },
    "relayFloor": {
      "perActionZat": 400,
      "status": "Zebra 7.2 node relay policy, minimum 800 per transaction"
    }
  },
  "data": {
    "interval": "month",
    "totals": {
      "byKind": {
        "transparent": {
          "txs": 61234,
          "measured": 60990,
          "unmeasured": 244,
          "buckets": {
            "zero": 0,
            "below400": 0,
            "below1000": 5302,
            "at1000": 512,
            "below5000": 80,
            "at5000": 27001,
            "above5000": 28095
          },
          "logicalActions": 121980,
          "atConvention": {
            "pct": 44.27,
            "numerator": 27001,
            "denominator": 60990
          },
          "belowConvention": {
            "pct": 9.66,
            "numerator": 5894,
            "denominator": 60990
          },
          "aboveConvention": {
            "pct": 46.06,
            "numerator": 28095,
            "denominator": 60990
          },
          "belowRelayFloor": {
            "pct": 0,
            "numerator": 0,
            "denominator": 60990
          },
          "atZip2009": {
            "pct": 0.84,
            "numerator": 512,
            "denominator": 60990
          }
        }
      }
    },
    "points": [
      {
        "periodStart": "2026-11-01",
        "byKind": {
          "transparent": {
            "txs": 61234,
            "measured": 60990,
            "unmeasured": 244,
            "buckets": {
              "zero": 0,
              "below400": 0,
              "below1000": 5302,
              "at1000": 512,
              "below5000": 80,
              "at5000": 27001,
              "above5000": 28095
            },
            "logicalActions": 121980,
            "atConvention": {
              "pct": 44.27,
              "numerator": 27001,
              "denominator": 60990
            },
            "belowConvention": {
              "pct": 9.66,
              "numerator": 5894,
              "denominator": 60990
            },
            "aboveConvention": {
              "pct": 46.06,
              "numerator": 28095,
              "denominator": 60990
            },
            "belowRelayFloor": {
              "pct": 0,
              "numerator": 0,
              "denominator": 60990
            },
            "atZip2009": {
              "pct": 0.84,
              "numerator": 512,
              "denominator": 60990
            }
          }
        }
      }
    ]
  },
  "unknowns": {},
  "asOf": 1765238400
}`,
      notes: [
        "ZIP 317 is a wallet convention, not consensus: a fee below it is not invalid. It is 1,000 per action from block 3,590,000 (ZIP 2009) and was 5,000 before; 400 per action is one node's relay policy, never the convention.",
        "Shares are over `measured` transactions; `unmeasured` sits beside them. A transaction is unmeasured when its logical actions cannot be checked: every transaction of a day and version in which one failed a consistency check, and every block past the last network upgrade whose layout was verified.",
        "Before ZIP 317 wallets (zcashd 5.5.0, 2023), fees followed ZIP 313's flat 1,000 zat and older defaults of 10,000: a pre-2023 share at the convention is not evidence of following ZIP 317, and a fee at 1,000 per action before block 3,590,000 is not evidence of following ZIP 2009.",
      ],
      toolNotes: [
        "Convention, not consensus. Shares are of measured txs; quote unmeasured. Matches before 2023 (at 1,000: before block 3,590,000) are coincidence.",
      ],
    },
    {
      id: "analytics-ironwood",
      method: "GET",
      path: "/v1/analytics/ironwood",
      title: "Where Ironwood's balance came from",
      description:
        "Ironwood's balance now, and the terms that account for it exactly: net from Orchard, Sapling and Sprout, net shielded from transparent, mined straight into the pool, minus fees paid out of it. Plus how many transactions carried an Ironwood bundle, how many shielded into it from transparent, and Orchard's migration into it, per day and as a share of Orchard before NU6.3.",
      params: [],
      exampleResponse: `{
  "query": {},
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/shielded"
  },
  "basis": "every term is the counterparty's own published value balance, netted across every transaction since activation; nothing is apportioned. balance = fromOrchard + fromSapling + fromSprout + fromTransparent + mined − feesPaid. \`orchard\` follows Orchard emptying into Ironwood per complete UTC day: \`migrated\` is the day's migrations from Orchard alone (the rule /v1/analytics/migrations applies, as Ironwood received them), \`remaining\` Orchard's balance at the day's last block, and \`shareMigrated\` everything migrated through the day as a share of Orchard's balance at the block before activation (\`beforeActivation\`). Migrations drawing on two or more pools at once, not necessarily Orchard, are counted apart in \`migratedFromSeveralPools\`, never apportioned.",
  "data": {
    "activationHeight": 3428143,
    "readAtHeight": 3558182,
    "balance": {
      "zat": 423480586675869,
      "zec": "4234805.86675869"
    },
    "sources": {
      "fromOrchard": {
        "zat": 330657423177817,
        "zec": "3306574.23177817"
      },
      "fromSapling": {
        "zat": 17119085832050,
        "zec": "171190.85832050"
      },
      "fromSprout": {
        "zat": 0,
        "zec": "0.00000000"
      },
      "fromTransparent": {
        "zat": 75090616796806,
        "zec": "750906.16796806"
      },
      "mined": {
        "zat": 620587881592,
        "zec": "6205.87881592"
      },
      "feesPaid": {
        "zat": 7127012396,
        "zec": "71.27012396"
      }
    },
    "migrated": {
      "zat": 347776509009867,
      "zec": "3477765.09009867"
    },
    "residual": {
      "zat": 0,
      "zec": "0.00000000"
    },
    "transactions": {
      "withIronwoodBundle": 443258,
      "shieldedFromTransparent": 96051
    },
    "orchard": {
      "beforeActivation": {
        "height": 3428142,
        "balance": {
          "zat": 366123341339978,
          "zec": "3661233.41339978"
        }
      },
      "latest": {
        "day": "2026-11-09",
        "closeHeight": 3556671,
        "remaining": {
          "zat": 32288292460656,
          "zec": "322882.92460656"
        },
        "migratedToIronwood": {
          "zat": 330088581555134,
          "zec": "3300885.81555134"
        },
        "migratedFromSeveralPools": {
          "zat": 457917400832,
          "zec": "4579.17400832"
        },
        "shareMigrated": {
          "pct": 90.16,
          "numerator": 330088581555134,
          "denominator": 366123341339978
        }
      },
      "days": [
        {
          "day": "2026-11-08",
          "closeHeight": 3553223,
          "remaining": {
            "zat": 32315446790549,
            "zec": "323154.46790549"
          },
          "migrated": {
            "zat": 4161165424,
            "zec": "41.61165424"
          },
          "migratedFromSeveralPools": {
            "zat": 0,
            "zec": "0.00000000"
          },
          "cumulative": {
            "zat": 330065884773336,
            "zec": "3300658.84773336"
          },
          "shareMigrated": {
            "pct": 90.15,
            "numerator": 330065884773336,
            "denominator": 366123341339978
          }
        },
        {
          "day": "2026-11-09",
          "closeHeight": 3556671,
          "remaining": {
            "zat": 32288292460656,
            "zec": "322882.92460656"
          },
          "migrated": {
            "zat": 22696781798,
            "zec": "226.96781798"
          },
          "migratedFromSeveralPools": {
            "zat": 0,
            "zec": "0.00000000"
          },
          "cumulative": {
            "zat": 330088581555134,
            "zec": "3300885.81555134"
          },
          "shareMigrated": {
            "pct": 90.16,
            "numerator": 330088581555134,
            "denominator": 366123341339978
          }
        }
      ]
    }
  },
  "unknowns": {},
  "asOf": 1794306416
}`,
      notes: [
        "`residual` is zero by construction and published so the identity can be checked: balance = fromOrchard + fromSapling + fromSprout + fromTransparent + mined − feesPaid.",
        "Each term is a counterparty's own published value balance, netted over every transaction since activation. Nothing is apportioned between pools.",
        "`orchard` follows Orchard emptying into Ironwood per complete UTC day: `migrated` is the day's migrations from Orchard alone, as Ironwood received them; `cumulative` their running total; `remaining` Orchard's balance at the day's last block (`closeHeight`). `latest.shareMigrated` is `migratedToIronwood` (the last day's `cumulative`) as a share of `beforeActivation.balance`, Orchard's balance at block 3,428,142, the block before NU6.3. `shareMigrated` is the same per day. Orchard also shrinks by unshielding, fees and migrations into other pools, so `cumulative` + `remaining` does not equal the base. Migrations drawing on two or more pools at once, not necessarily Orchard, are in `migratedFromSeveralPools`, never in the share. The example response is abridged to the last two days.",
      ],
      toolNotes: [
        "balance = fromOrchard + fromSapling + fromSprout + fromTransparent + mined − feesPaid (`residual` 0); nothing is apportioned.",
        "`orchard.latest.shareMigrated`: migrations from Orchard alone over Orchard at block 3,428,142, before NU6.3.",
      ],
    },
    {
      id: "analytics-records",
      method: "GET",
      path: "/v1/analytics/records",
      title: "All-time fee and value records",
      description:
        "The lowest, lowest non-zero and highest fee ever paid by a transaction and by a whole block, the range of transparent value moved by a single transaction, the largest single shielding, unshielding and migration, and how many transactions of each kind were ever mined (`transactionsByKind`).",
      params: [],
      exampleResponse: `{
  "query": {},
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/charts/median-fee"
  },
  "basis": "coinbase excluded throughout. A record is named only when it is unique (ties = 1). transparentValue covers transactions with a public amount only — never the largest transaction on Zcash, whose shielded amounts are encrypted. crossings are the largest single shielding (transparent value into the pools), unshielding (out of them) and pool migration, each measured by the balances the pools themselves publish.",
  "data": {
    "fees": {
      "transaction": {
        "lowest": {
          "amount": {
            "zat": 0,
            "zec": "0.00000000"
          },
          "ties": 61045,
          "txid": null,
          "height": null
        },
        "lowestNonZero": {
          "amount": {
            "zat": 1,
            "zec": "0.00000001"
          },
          "ties": 2464,
          "txid": null,
          "height": null
        },
        "highest": {
          "amount": {
            "zat": 98784262808,
            "zec": "987.84262808"
          },
          "ties": 1,
          "txid": "7a34e0c7bd9a381fa915da188da0a039d32d7d7b9bdec386757f5de2ec35c9d1",
          "height": 3065135
        },
        "considered": 15653995
      },
      "block": {
        "lowest": {
          "amount": {
            "zat": 0,
            "zec": "0.00000000"
          },
          "ties": 873532,
          "height": null
        },
        "lowestNonZero": {
          "amount": {
            "zat": 1,
            "zec": "0.00000001"
          },
          "ties": 436,
          "height": null
        },
        "highest": {
          "amount": {
            "zat": 98784262808,
            "zec": "987.84262808"
          },
          "ties": 1,
          "height": 3065135
        },
        "considered": 3731052
      }
    },
    "transparentValue": {
      "lowest": {
        "amount": {
          "zat": 54,
          "zec": "0.00000054"
        },
        "ties": 12,
        "txid": null,
        "height": null
      },
      "highest": {
        "amount": {
          "zat": 87294301279739,
          "zec": "872943.01279739"
        },
        "ties": 1,
        "txid": "d913e08e76ea94896b7ef20e680b806c3e8864adbbc55e900167fefd8389dd10",
        "height": 2889330
      },
      "considered": 13934592,
      "coveredThroughHeight": 3730776
    },
    "crossings": {
      "shielding": {
        "amount": {
          "zat": 29999999985000,
          "zec": "299999.99985000"
        },
        "ties": 1,
        "txid": "dee6b35718a1a0aa20e9ebe68ba992ff7e31bb24fed63285120bf6f3c90d9617",
        "height": 2848699,
        "considered": 1214476
      },
      "unshielding": {
        "amount": {
          "zat": 20207620725000,
          "zec": "202076.20725000"
        },
        "ties": 1,
        "txid": "e179e5b0f9fec1c6a9718b1dbe8cedddf1d8e494db276fe72c047a153365a163",
        "height": 3190907,
        "considered": 1497479
      },
      "migration": {
        "amount": {
          "zat": 6190098320484,
          "zec": "61900.98320484"
        },
        "ties": 1,
        "txid": "0a99f9e23dbe0b8cc7a6b053e5e494b6e04a65e1b463546e7f052ed5f023e345",
        "height": 3614285,
        "considered": 75473
      },
      "coveredThroughDay": "2026-12-30"
    },
    "transactionsByKind": {
      "basis": "every transaction mined from the first block through coveredThroughHeight. Here coinbase is counted, as a kind of its own; every other figure in this answer leaves it out. mixedByDirection splits mixed and adds nothing to total.",
      "coveredThroughHeight": 3729415,
      "total": 19379474,
      "transparent": 11200252,
      "mixed": 2731575,
      "fullyShielded": 1718231,
      "coinbase": 3729416,
      "mixedByDirection": {
        "shielding": 1213806,
        "unshielding": 1496817,
        "indeterminate": 20952
      }
    }
  },
  "unknowns": {},
  "asOf": 1798629509
}`,
      notes: [
        "A record is named (txid or height) only when it is unique: the lowest fee is 0 with tens of thousands of ties, so naming one would be arbitrary.",
        '`transparentValue` covers transactions with a public amount only — never "the largest transaction on Zcash", whose shielded amounts are encrypted.',
        "`transactionsByKind` counts every transaction from the first block through `coveredThroughHeight`. It is the one part that counts coinbase, as a kind of its own: `total` is the four kinds added up. `mixedByDirection` splits `mixed` by which way value crossed, `indeterminate` where pools moved both ways.",
        "It is null (`unmeasured`) while the counts are being rebuilt or do not cover every block; the records above still answer.",
      ],
      toolNotes: [
        "Named only when unique (ties = 1). transparentValue covers public amounts only, never the largest Zcash transaction. Only transactionsByKind counts coinbase, on its own.",
      ],
    },
    ...HISTORY_ENDPOINTS,
  ],
};
