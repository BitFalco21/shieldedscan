import type { ApiEndpoint } from "../types";

/** Figures for any period of the chain's history, from the day tables: part of the Analytics group. */
export const HISTORY_ENDPOINTS: ApiEndpoint[] = [
  {
    id: "analytics-blocks",
    method: "GET",
    path: "/v1/analytics/blocks",
    title: "Blocks by hour, day or month, and the time between them",
    description:
      "Blocks, transactions by kind, fees, and block intervals (average, longest, over 10, 30 and 60 minutes) for any window; to the minute for up to 7 days.",
    params: [
      {
        name: "from",
        kind: "query",
        type: "YYYY-MM-DD",
        required: false,
        description: "First UTC day, or minute (`YYYY-MM-DDTHH:MMZ`). Absent: October 2016.",
        example: "2023-03-15T14:00Z",
      },
      {
        name: "to",
        kind: "query",
        type: "YYYY-MM-DD",
        required: false,
        description:
          "Day the window ends BEFORE, or minute (`YYYY-MM-DDTHH:MMZ`). Absent: through today.",
        example: "2023-03-15T15:00Z",
      },
      {
        name: "interval",
        kind: "query",
        type: "hour | day | month",
        required: false,
        description: "Default hour up to 7 days, else month; day: at most 366 days.",
      },
    ],
    exampleResponse: `{
  "query": {
    "from": "2023-03-15T14:00Z",
    "to": "2023-03-15T15:00Z",
    "interval": "hour"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/api-docs#analytics-blocks"
  },
  "basis": "blocks by the time in their header, UTC. A block's interval is its header time less that of the block below it, so it belongs to the period the block that ended it falls in, and can be negative: miners set these times. \`average\` is over the period's blocks; \`longest.height\` is the block that ended the longest one, the lowest where \`ties\` is above 1. \`fees.blocks\` is how many of the period's blocks have a known fee total, which \`fees.value\` sums. Coinbase transactions are left out of \`transactions\` and counted apart: one per block.",
  "data": {
    "interval": "hour",
    "totals": {
      "blocks": 39,
      "heights": {
        "first": 2017065,
        "last": 2017103
      },
      "transactions": {
        "total": 280,
        "transparent": 132,
        "mixed": 115,
        "fullyShielded": 33,
        "coinbase": 39
      },
      "fees": {
        "value": {
          "zat": 12674181,
          "zec": "0.12674181"
        },
        "blocks": 39
      },
      "intervals": {
        "averageSeconds": 95.3,
        "longest": {
          "seconds": 284,
          "height": 2017065,
          "ties": 1
        },
        "over10Minutes": 0,
        "over30Minutes": 0,
        "over60Minutes": 0
      }
    },
    "points": [
      {
        "periodStart": "2023-03-15T14:00Z",
        "complete": true,
        "blocks": 39,
        "heights": {
          "first": 2017065,
          "last": 2017103
        },
        "transactions": {
          "total": 280,
          "transparent": 132,
          "mixed": 115,
          "fullyShielded": 33,
          "coinbase": 39
        },
        "fees": {
          "value": {
            "zat": 12674181,
            "zec": "0.12674181"
          },
          "blocks": 39
        },
        "intervals": {
          "averageSeconds": 95.3,
          "longest": {
            "seconds": 284,
            "height": 2017065,
            "ties": 1
          },
          "over10Minutes": 0,
          "over30Minutes": 0,
          "over60Minutes": 0
        }
      }
    ]
  },
  "unknowns": {},
  "asOf": 1798646400
}`,
    notes: [
      "`complete: false` marks a point the window cuts or that is not over. `data` is `null`, with its reason in `unknowns`, for a window nothing is counted of yet.",
      "An hour without a block is listed with `blocks: 0`: the gap is real, not missing data.",
      "A window of at most 7 days is read from the blocks themselves, through the newest one. A longer one is read from daily counts, which are brought up to date every ten minutes.",
      "Miners set header times, so an interval can be negative, and it is not when a block reached the network.",
    ],
    toolNotes: [
      "complete: false is a part of a period. blocks: 0 is a counted zero. transactions excludes coinbase (one per block).",
    ],
  },
  {
    id: "analytics-largest",
    method: "GET",
    path: "/v1/analytics/largest",
    title: "Largest transactions of a period, and how many reached an amount",
    description:
      "The largest transactions of any window by public amount, and how many reached each amount from 0.01 to 5,000,000 ZEC.",
    params: [
      {
        name: "by",
        kind: "query",
        type: "transparent | shielding | unshielding | migration",
        required: false,
        description:
          "What is ranked: ZEC paid to transparent outputs, or spent from them when none was paid (default), or crossing into, out of, or between shielded pools.",
        example: "shielding",
      },
      {
        name: "from",
        kind: "query",
        type: "YYYY-MM-DD",
        required: false,
        description: "First UTC day. Absent: October 2016.",
        example: "2021-05-01",
      },
      {
        name: "to",
        kind: "query",
        type: "YYYY-MM-DD",
        required: false,
        description: "Day the window ends BEFORE. Absent: through today.",
        example: "2021-06-01",
      },
      {
        name: "limit",
        kind: "query",
        type: "1-25",
        required: false,
        description: "How many to list. Default 10.",
        example: "2",
      },
    ],
    exampleResponse: `{
  "query": {
    "by": "shielding",
    "from": "2021-05-01",
    "to": "2021-06-01",
    "limit": 2
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/api-docs#analytics-largest"
  },
  "basis": "\`transparent\` ranks transactions by what they paid to transparent outputs, change included, so it can exceed what changed hands; a transaction that paid none, such as a shielding without change, counts by what it spent from them. Coinbase is left out. \`shielding\` and \`unshielding\` rank by what crossed into or out of the shielded pools, and \`migration\` by what moved between two pools, each published by the pools themselves. What moves inside a pool is encrypted and appears nowhere here. \`counts\` is how many of the period's transactions reached each amount.",
  "data": {
    "by": "shielding",
    "transactions": [
      {
        "rank": 1,
        "txid": "094a591ace92e57a89c997b496c89147ddcb3d25f4b98cba22db2578ceba0500",
        "value": {
          "zat": 2000000000000,
          "zec": "20000.00000000"
        },
        "kind": "mixed",
        "height": 1253790,
        "timestamp": 1621342825
      },
      {
        "rank": 2,
        "txid": "53bf1b589daad64c3c31c660b9c6422992e59fd15710c79d33dc242d43d687a2",
        "value": {
          "zat": 769831561404,
          "zec": "7698.31561404"
        },
        "kind": "mixed",
        "height": 1266869,
        "timestamp": 1622329237
      }
    ],
    "tiedAtEnd": false,
    "counts": {
      "transactions": 7449,
      "atLeast": [
        {
          "value": {
            "zat": 10000000000,
            "zec": "100.00000000"
          },
          "transactions": 558
        },
        {
          "value": {
            "zat": 100000000000,
            "zec": "1000.00000000"
          },
          "transactions": 16
        },
        {
          "value": {
            "zat": 1000000000000,
            "zec": "10000.00000000"
          },
          "transactions": 1
        }
      ],
      "unmeasured": 0
    }
  },
  "unknowns": {},
  "asOf": 1798646400
}`,
    notes: [
      "`counts.atLeast` steps by 1, 2 and 5 up to the first amount nothing reached; the example shows three of its rows.",
      "`tiedAtEnd` is true when a transaction left out has the same amount as the last one listed.",
      "`counts.unmeasured` is the transactions of this kind whose amount this explorer cannot state, or whose net amount is below zero; they are in no other count.",
    ],
    toolNotes: [
      "Public amounts only: never call one the largest Zcash transaction. transparent includes change.",
    ],
  },
  {
    id: "analytics-tx-versions",
    method: "GET",
    path: "/v1/analytics/tx-versions",
    title: "Transactions by version",
    description: "Counts by version number (1 to 7) and kind, by day or month.",
    params: [
      {
        name: "from",
        kind: "query",
        type: "YYYY-MM-DD",
        required: false,
        description: "First UTC day. Absent: October 2016.",
        example: "2023-01-01",
      },
      {
        name: "to",
        kind: "query",
        type: "YYYY-MM-DD",
        required: false,
        description: "Day the window ends BEFORE. Absent: through today.",
        example: "2023-02-01",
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
    "from": "2023-01-01",
    "to": "2023-02-01",
    "interval": "month"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/api-docs#analytics-tx-versions"
  },
  "basis": "every transaction in the chain by the version number it carries and its privacy kind. A version is a format, not a pool: v4 can carry Sprout and Sapling, v5 Sapling and Orchard, v6 Ironwood too.",
  "data": {
    "interval": "month",
    "totals": {
      "transactions": 140472,
      "versions": [
        {
          "version": 4,
          "transactions": 103742,
          "byKind": {
            "transparent": 65658,
            "mixed": 4136,
            "fullyShielded": 674,
            "coinbase": 33274
          }
        },
        {
          "version": 5,
          "transactions": 36730,
          "byKind": {
            "transparent": 4680,
            "mixed": 9870,
            "fullyShielded": 19930,
            "coinbase": 2250
          }
        }
      ]
    },
    "points": [
      {
        "periodStart": "2023-01-01",
        "complete": true,
        "transactions": 140472,
        "versions": [
          {
            "version": 4,
            "transactions": 103742,
            "byKind": {
              "transparent": 65658,
              "mixed": 4136,
              "fullyShielded": 674,
              "coinbase": 33274
            }
          },
          {
            "version": 5,
            "transactions": 36730,
            "byKind": {
              "transparent": 4680,
              "mixed": 9870,
              "fullyShielded": 19930,
              "coinbase": 2250
            }
          }
        ]
      }
    ]
  },
  "unknowns": {},
  "asOf": 1798646400
}`,
    toolNotes: ["Counts coinbase, as its own kind."],
  },
  {
    id: "analytics-output-types",
    method: "GET",
    path: "/v1/analytics/output-types",
    title: "Transparent outputs by type, OP_RETURN included",
    description:
      "Transparent outputs created by script type (`nulldata` is OP_RETURN), and transactions carrying each, by day or month.",
    params: [
      {
        name: "from",
        kind: "query",
        type: "YYYY-MM-DD",
        required: false,
        description: "First UTC day. Absent: October 2016.",
        example: "2023-01-01",
      },
      {
        name: "to",
        kind: "query",
        type: "YYYY-MM-DD",
        required: false,
        description: "Day the window ends BEFORE. Absent: through today.",
        example: "2023-02-01",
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
    "from": "2023-01-01",
    "to": "2023-02-01",
    "interval": "month"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/api-docs#analytics-output-types"
  },
  "basis": "every transparent output created, by the script type our node names: \`pubkeyhash\` pays a t1 address, \`scripthash\` a t3 address, \`nulldata\` is OP_RETURN, which carries data and pays nobody, \`pq-bonsai\` is a post-quantum output. \`transactions\` counts those with at least one output of that type, so a transaction with two types is in both.",
  "data": {
    "interval": "month",
    "totals": {
      "outputs": 765550,
      "types": [
        {
          "type": "nulldata",
          "outputs": 197,
          "transactions": 197,
          "outputsByKind": {
            "transparent": 197,
            "mixed": 0,
            "fullyShielded": 0,
            "coinbase": 0
          }
        },
        {
          "type": "pubkeyhash",
          "outputs": 645422,
          "transactions": 112524,
          "outputsByKind": {
            "transparent": 549707,
            "mixed": 57941,
            "fullyShielded": 0,
            "coinbase": 37774
          }
        },
        {
          "type": "scripthash",
          "outputs": 119931,
          "transactions": 41246,
          "outputsByKind": {
            "transparent": 11868,
            "mixed": 1491,
            "fullyShielded": 0,
            "coinbase": 106572
          }
        }
      ]
    },
    "points": [
      {
        "periodStart": "2023-01-01",
        "complete": true,
        "outputs": 765550,
        "types": [
          {
            "type": "nulldata",
            "outputs": 197,
            "transactions": 197,
            "outputsByKind": {
              "transparent": 197,
              "mixed": 0,
              "fullyShielded": 0,
              "coinbase": 0
            }
          },
          {
            "type": "pubkeyhash",
            "outputs": 645422,
            "transactions": 112524,
            "outputsByKind": {
              "transparent": 549707,
              "mixed": 57941,
              "fullyShielded": 0,
              "coinbase": 37774
            }
          },
          {
            "type": "scripthash",
            "outputs": 119931,
            "transactions": 41246,
            "outputsByKind": {
              "transparent": 11868,
              "mixed": 1491,
              "fullyShielded": 0,
              "coinbase": 106572
            }
          }
        ]
      }
    ]
  },
  "unknowns": {},
  "asOf": 1798646400
}`,
    toolNotes: ["transactions do not add up across types: one can carry several."],
  },
];
