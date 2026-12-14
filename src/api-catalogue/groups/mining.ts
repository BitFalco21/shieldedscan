import { MINING_POOLS } from "@/domain/mining-pools";
import type { ApiGroup } from "../types";

/**
 * The `/miners` page on the public API: who mined by reviewed mining pool, one pool, each pool's
 * share over time, and the NSM. Examples are the fixture chain's answers, pinned whole.
 */
export const MINING_GROUP: ApiGroup = {
  id: "mining",
  label: "Mining pools",
  endpoints: [
    {
      id: "mining-pools",
      method: "GET",
      path: "/v1/analytics/mining-pools",
      title: "Who mined, by mining pool",
      description:
        "Blocks, share, reward, fees and USD per reviewed mining pool over the window, with its addresses and the unattributed.",
      params: [
        {
          name: "window",
          kind: "query",
          type: "7d | 30d | 90d | 1y | all",
          required: false,
          description:
            "The last 7, 30, 90 or 365 UTC days, today included, or `all` of history. Default 30d.",
          example: "7d",
        },
      ],
      exampleResponse: `{
  "query": {
    "window": "7d"
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/miners"
  },
  "basis": "A mining pool here is this explorer's reviewed label on specific payout addresses (each address carries its \`basis\`), plus the shielded coinbases whose own tag carries the pool's reviewed marker (\`shieldedBlocks\`; basis \`coinbase-tag\`, self-declared); a transparent payout is never named from its tag. A pool's figures add up those and nothing else. Addresses no label names stay in \`unattributed\`, each its own row and never merged; some of their blocks may be a pool's, so a pool's share is a lower bound. Every share is of every block in the window, unattributed, shielded-coinbase and unrecorded ones included. \`reward\` is what the coinbase paid the address, its subsidy share plus its fee share, so it already contains \`fees\`: never add the two. From NU7 a miner keeps 40% of a block's fees and 60% goes to the NSM (/v1/analytics/nsm). A shielded coinbase (ZIP 213) hides its payee, not its amount: \`byKind.shieldedCoinbase\` states every one, named or not; \`unnamedShieldedCoinbase\` is the part no marker names. \`valueUsd\` values each closed UTC day at that day's stored close and today at the live price; \`floor\` marks a closed day with no stored close, left out rather than priced at 0. Windows are the last 7, 30, 90 or 365 UTC days, today unfinished, or all of history from \`historyFrom\`; blocks that paid a bare public key have no address and are counted apart.",
  "data": {
    "window": {
      "key": "7d",
      "fromDay": "2026-11-02",
      "toDay": "2026-11-08",
      "fromHeight": 3538694,
      "toHeight": 3552856,
      "daysComputed": 7,
      "daysExpected": 7
    },
    "historyFrom": "2016-10-28",
    "blocks": 14163,
    "byKind": {
      "transparent": {
        "blocks": 13399,
        "share": {
          "pct": 94.61,
          "numerator": 13399,
          "denominator": 14163
        },
        "addresses": 28
      },
      "shieldedCoinbase": {
        "blocks": 764,
        "share": {
          "pct": 5.39,
          "numerator": 764,
          "denominator": 14163
        },
        "reward": {
          "zat": 53217651119,
          "zec": "532.17651119"
        },
        "fees": {
          "zat": 50983775,
          "zec": "0.50983775"
        },
        "valueUsd": {
          "usd": 661200.15,
          "floor": false
        }
      },
      "noAddress": {
        "blocks": 0,
        "share": {
          "pct": 0,
          "numerator": 0,
          "denominator": 14163
        }
      },
      "unrecorded": {
        "blocks": 0,
        "share": {
          "pct": 0,
          "numerator": 0,
          "denominator": 14163
        }
      }
    },
    "pools": [
      {
        "id": "viabtc",
        "name": "ViaBTC",
        "blocks": 4648,
        "share": {
          "pct": 32.82,
          "numerator": 4648,
          "denominator": 14163
        },
        "reward": {
          "zat": 322687375232,
          "zec": "3226.87375232"
        },
        "fees": {
          "zat": 270704428,
          "zec": "2.70704428"
        },
        "valueUsd": {
          "usd": 4026981.32,
          "floor": false
        },
        "shieldedBlocks": 0,
        "shieldedReward": {
          "zat": 0,
          "zec": "0.00000000"
        },
        "addresses": [
          {
            "address": "t1MKn34KBa8Xh4g8qU8psibBXvURafphVn7",
            "blocks": 2952,
            "share": {
              "pct": 20.84,
              "numerator": 2952,
              "denominator": 14163
            },
            "reward": {
              "zat": 215385128768,
              "zec": "2153.85128768"
            },
            "fees": {
              "zat": 135126308,
              "zec": "1.35126308"
            },
            "firstHeight": 3538695,
            "lastHeight": 3552856,
            "basis": "pool-published"
          },
          {
            "address": "t1SEgZvXCu3ceE42qrq5pCeSq7HbLjX8NJv",
            "blocks": 1696,
            "share": {
              "pct": 11.97,
              "numerator": 1696,
              "denominator": 14163
            },
            "reward": {
              "zat": 107302246464,
              "zec": "1073.02246464"
            },
            "fees": {
              "zat": 135578120,
              "zec": "1.35578120"
            },
            "firstHeight": 3538712,
            "lastHeight": 3552849,
            "basis": "pool-published"
          }
        ]
      },
      {
        "id": "foundry",
        "name": "Foundry USA",
        "blocks": 2403,
        "share": {
          "pct": 16.97,
          "numerator": 2403,
          "denominator": 14163
        },
        "reward": {
          "zat": 165779669082,
          "zec": "1657.79669082"
        },
        "fees": {
          "zat": 154666926,
          "zec": "1.54666926"
        },
        "valueUsd": {
          "usd": 2069397.68,
          "floor": false
        },
        "shieldedBlocks": 0,
        "shieldedReward": {
          "zat": 0,
          "zec": "0.00000000"
        },
        "addresses": [
          {
            "address": "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP",
            "blocks": 2403,
            "share": {
              "pct": 16.97,
              "numerator": 2403,
              "denominator": 14163
            },
            "reward": {
              "zat": 165779669082,
              "zec": "1657.79669082"
            },
            "fees": {
              "zat": 154666926,
              "zec": "1.54666926"
            },
            "firstHeight": 3538702,
            "lastHeight": 3552847,
            "basis": "coinbase-tag"
          }
        ]
      },
      {
        "id": "f2pool",
        "name": "F2Pool",
        "blocks": 2074,
        "share": {
          "pct": 14.64,
          "numerator": 2074,
          "denominator": 14163
        },
        "reward": {
          "zat": 147008040219,
          "zec": "1470.08040219"
        },
        "fees": {
          "zat": 174705087,
          "zec": "1.74705087"
        },
        "valueUsd": {
          "usd": 1833856.48,
          "floor": false
        },
        "shieldedBlocks": 0,
        "shieldedReward": {
          "zat": 0,
          "zec": "0.00000000"
        },
        "addresses": [
          {
            "address": "t1PEp2GJLSdhDfCKqc2J211WKDUS1NfoQNy",
            "blocks": 2074,
            "share": {
              "pct": 14.64,
              "numerator": 2074,
              "denominator": 14163
            },
            "reward": {
              "zat": 147008040219,
              "zec": "1470.08040219"
            },
            "fees": {
              "zat": 174705087,
              "zec": "1.74705087"
            },
            "firstHeight": 3538707,
            "lastHeight": 3552855,
            "basis": "coinbase-tag"
          }
        ]
      }
    ],
    "unnamedShieldedCoinbase": {
      "blocks": 764,
      "share": {
        "pct": 5.39,
        "numerator": 764,
        "denominator": 14163
      },
      "reward": {
        "zat": 53217651119,
        "zec": "532.17651119"
      },
      "fees": {
        "zat": 50983775,
        "zec": "0.50983775"
      },
      "valueUsd": {
        "usd": 661200.15,
        "floor": false
      }
    },
    "unattributed": {
      "blocks": 332,
      "addresses": 16,
      "share": {
        "pct": 2.34,
        "numerator": 332,
        "denominator": 14163
      },
      "reward": {
        "zat": 21850899309,
        "zec": "218.50899309"
      },
      "fees": {
        "zat": 19774368,
        "zec": "0.19774368"
      },
      "valueUsd": {
        "usd": 273221.33,
        "floor": false
      },
      "largest": [
        {
          "address": "t1fpcZ2Dbwn4oj35oWBTUhtmUciSq7HG7LU",
          "blocks": 123,
          "share": {
            "pct": 0.87,
            "numerator": 123,
            "denominator": 14163
          },
          "reward": {
            "zat": 9637155275,
            "zec": "96.37155275"
          },
          "fees": {
            "zat": 12155183,
            "zec": "0.12155183"
          },
          "firstHeight": 3538789,
          "lastHeight": 3552806
        },
        {
          "address": "t1Na7ykQ6vE4CbxBPuUDUQx5n6aEWXu1VQq",
          "blocks": 110,
          "share": {
            "pct": 0.78,
            "numerator": 110,
            "denominator": 14163
          },
          "reward": {
            "zat": 6420234152,
            "zec": "64.20234152"
          },
          "fees": {
            "zat": 3567368,
            "zec": "0.03567368"
          },
          "firstHeight": 3538790,
          "lastHeight": 3552838
        }
      ]
    }
  },
  "unknowns": {},
  "asOf": 1794173057
}`,
      notes: [
        "The example response is abridged: three of the pools and two of the largest unattributed addresses, so its rows do not add up to its totals.",
        "A pool is this explorer's reviewed label on specific payout addresses, the same labels `/v1/labels` lists; its figures add up those addresses, and the shielded coinbases its own marker names, and nothing else. An address no label names stays in `unattributed`, its own row, never merged.",
        "Every share is of every block in the window. Unattributed blocks may belong to any pool, so a pool's share is a lower bound.",
        "`reward` already contains `fees`: never add the two. From NU7 a miner keeps 40% of a block's fees; the other 60% goes to the NSM (`/v1/analytics/nsm`).",
        "A shielded coinbase hides its payee, not its amount: `byKind.shieldedCoinbase` carries its blocks and what those coinbases paid into the pools. A pool's `shieldedBlocks` are the ones whose own tag carries its reviewed marker (self-declared, so basis `coinbase-tag`); `unnamedShieldedCoinbase` is the rest.",
        "`valueUsd` values each closed UTC day at that day's close and today at the live price; `floor: true` means a day had no close and its ZEC is left out.",
        "Blocks before 2018 that paid their miner to a bare public key have no address: they are counted in `byKind.noAddress`, and their reward is in no row.",
      ],
      toolNotes: [
        "A pool: its reviewed payout addresses and shielded coinbases tagged with its marker. Unattributed blocks may be any pool's: shares are lower bounds. reward includes fees.",
      ],
    },
    {
      id: "mining-pool",
      method: "GET",
      path: "/v1/analytics/mining-pools/{pool}",
      title: "One mining pool",
      description:
        "One pool: its reviewed addresses and marker, window figures and newest blocks, paged by cursor.",
      params: [
        {
          name: "pool",
          kind: "path",
          type: Object.keys(MINING_POOLS).join(" | "),
          required: true,
          description: "The pool's id.",
          example: "foundry",
        },
        {
          name: "window",
          kind: "query",
          type: "7d | 30d | 90d | 1y | all",
          required: false,
          description:
            "The last 7, 30, 90 or 365 UTC days, today included, or `all` of history. Default 30d.",
          example: "7d",
        },
        {
          name: "limit",
          kind: "query",
          type: "integer",
          required: false,
          description: "Blocks per page, 1 to 20. Default 20.",
          example: "2",
        },
        {
          name: "cursor",
          kind: "query",
          type: "string",
          required: false,
          description: "A `nextCursor` from this endpoint, for older blocks.",
        },
      ],
      exampleResponse: `{
  "query": {
    "window": "7d",
    "limit": 2,
    "cursor": null
  },
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/miners/foundry"
  },
  "basis": "A mining pool here is this explorer's reviewed label on specific payout addresses (each address carries its \`basis\`), plus the shielded coinbases whose own tag carries the pool's reviewed marker (\`shieldedBlocks\`; basis \`coinbase-tag\`, self-declared); a transparent payout is never named from its tag. A pool's figures add up those and nothing else. Addresses no label names stay in \`unattributed\`, each its own row and never merged; some of their blocks may be a pool's, so a pool's share is a lower bound. Every share is of every block in the window, unattributed, shielded-coinbase and unrecorded ones included. \`reward\` is what the coinbase paid the address, its subsidy share plus its fee share, so it already contains \`fees\`: never add the two. From NU7 a miner keeps 40% of a block's fees and 60% goes to the NSM (/v1/analytics/nsm). A shielded coinbase (ZIP 213) hides its payee, not its amount: \`byKind.shieldedCoinbase\` states every one, named or not; \`unnamedShieldedCoinbase\` is the part no marker names. \`valueUsd\` values each closed UTC day at that day's stored close and today at the live price; \`floor\` marks a closed day with no stored close, left out rather than priced at 0. Windows are the last 7, 30, 90 or 365 UTC days, today unfinished, or all of history from \`historyFrom\`; blocks that paid a bare public key have no address and are counted apart.",
  "data": {
    "pool": {
      "id": "foundry",
      "name": "Foundry USA"
    },
    "reviewedAddresses": [
      {
        "address": "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP",
        "basis": "coinbase-tag"
      }
    ],
    "reviewedMarkers": [],
    "window": {
      "key": "7d",
      "fromDay": "2026-11-02",
      "toDay": "2026-11-08",
      "fromHeight": 3538694,
      "toHeight": 3552856,
      "daysComputed": 7,
      "daysExpected": 7
    },
    "historyFrom": "2016-10-28",
    "totals": {
      "blocks": 2403,
      "share": {
        "pct": 16.97,
        "numerator": 2403,
        "denominator": 14163
      },
      "reward": {
        "zat": 165779669082,
        "zec": "1657.79669082"
      },
      "fees": {
        "zat": 154666926,
        "zec": "1.54666926"
      },
      "valueUsd": {
        "usd": 2069397.68,
        "floor": false
      },
      "shieldedBlocks": 0,
      "shieldedReward": {
        "zat": 0,
        "zec": "0.00000000"
      },
      "addresses": [
        {
          "address": "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP",
          "blocks": 2403,
          "share": {
            "pct": 16.97,
            "numerator": 2403,
            "denominator": 14163
          },
          "reward": {
            "zat": 165779669082,
            "zec": "1657.79669082"
          },
          "fees": {
            "zat": 154666926,
            "zec": "1.54666926"
          },
          "firstHeight": 3538702,
          "lastHeight": 3552847,
          "basis": "coinbase-tag"
        }
      ]
    },
    "blocks": {
      "items": [
        {
          "height": 3552847,
          "timestamp": 1794172766,
          "time": "2026-11-08T21:19:26.000Z",
          "address": "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP",
          "shieldedCoinbase": false,
          "reward": {
            "zat": 41666668,
            "zec": "0.41666668"
          }
        },
        {
          "height": 3552840,
          "timestamp": 1794172637,
          "time": "2026-11-08T21:17:17.000Z",
          "address": "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP",
          "shieldedCoinbase": false,
          "reward": {
            "zat": 41715756,
            "zec": "0.41715756"
          }
        }
      ],
      "nextCursor": "MzU1Mjg0MHwzNTUyODQw"
    }
  },
  "unknowns": {},
  "asOf": 1794173058
}`,
      notes: [
        "`blocks` pages back to the first block, newest first.",
        "A pool that mined nothing in the window answers with zero blocks: a measurement, not an outage.",
        "A block whose coinbase is shielded and carries the pool's reviewed marker has `shieldedCoinbase: true` and `address: null`, its reason `shielded` in `unknowns`: the payee is encrypted, the reward is not.",
      ],
      toolNotes: [],
    },
    {
      id: "mining-pools-series",
      method: "GET",
      path: "/v1/analytics/mining-pools/series",
      title: "Each mining pool's share over time",
      description:
        "Each mining pool's blocks, share, reward and fees per month since 2016 (or per day for one pool), and how many pools mined 51%.",
      params: [
        {
          name: "interval",
          kind: "query",
          type: "month | day",
          required: false,
          description: "Default month. day needs pool.",
        },
        {
          name: "pool",
          kind: "query",
          type: "string",
          required: false,
          description:
            "One group: a pool id, unattributed, shielded or no-address. Absent, every group.",
          example: "foundry",
        },
      ],
      exampleResponse: `{
  "query": {
    "interval": "month",
    "pool": null
  },
  "coverage": {
    "status": "complete",
    "notes": [
      "The period starting 2026-12-01 holds today and is still running."
    ]
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/miners"
  },
  "basis": "A mining pool here is this explorer's reviewed label on specific payout addresses (each address carries its \`basis\`), plus the shielded coinbases whose own tag carries the pool's reviewed marker (\`shieldedBlocks\`; basis \`coinbase-tag\`, self-declared); a transparent payout is never named from its tag. A pool's figures add up those and nothing else. Addresses no label names stay in \`unattributed\`, each its own row and never merged; some of their blocks may be a pool's, so a pool's share is a lower bound. Every share is of every block in the window, unattributed, shielded-coinbase and unrecorded ones included. \`reward\` is what the coinbase paid the address, its subsidy share plus its fee share, so it already contains \`fees\`: never add the two. From NU7 a miner keeps 40% of a block's fees and 60% goes to the NSM (/v1/analytics/nsm). A shielded coinbase (ZIP 213) hides its payee, not its amount: \`byKind.shieldedCoinbase\` states every one, named or not; \`unnamedShieldedCoinbase\` is the part no marker names. \`valueUsd\` values each closed UTC day at that day's stored close and today at the live price; \`floor\` marks a closed day with no stored close, left out rather than priced at 0. Windows are the last 7, 30, 90 or 365 UTC days, today unfinished, or all of history from \`historyFrom\`; blocks that paid a bare public key have no address and are counted apart. Each period's share is of every block in that period, and a period lists only the groups that mined in it. A pool's cell holds its marker-named shielded coinbases (\`shieldedBlocks\`), so the \`shielded\` group holds only those no marker names. \`majority.pools\` is how many reviewed pools, largest first, mined 51% of the period's blocks; attributing more blocks could only lower it, and it is null when every reviewed pool together mined less. Months run from 2016-10-28; days cover the trailing year.",
  "data": {
    "interval": "month",
    "fromDay": "2016-10-28",
    "toDay": "2026-12-03",
    "groups": [
      {
        "id": "viabtc",
        "name": "ViaBTC",
        "kind": "mining-pool"
      },
      {
        "id": "foundry",
        "name": "Foundry USA",
        "kind": "mining-pool"
      },
      {
        "id": "f2pool",
        "name": "F2Pool",
        "kind": "mining-pool"
      },
      {
        "id": "luxor",
        "name": "Luxor",
        "kind": "mining-pool"
      },
      {
        "id": "2miners",
        "name": "2Miners",
        "kind": "mining-pool"
      },
      {
        "id": "antpool",
        "name": "AntPool",
        "kind": "mining-pool"
      },
      {
        "id": "kupool",
        "name": "KuPool",
        "kind": "mining-pool"
      },
      {
        "id": "kryptex",
        "name": "Kryptex",
        "kind": "mining-pool"
      },
      {
        "id": "nicehash",
        "name": "NiceHash",
        "kind": "mining-pool"
      },
      {
        "id": "mining-dutch",
        "name": "Mining-Dutch",
        "kind": "mining-pool"
      },
      {
        "id": "zec-mining-pool",
        "name": "ZEC Mining Pool",
        "kind": "mining-pool"
      },
      {
        "id": "sluicey",
        "name": "Sluicey",
        "kind": "mining-pool"
      },
      {
        "id": "unattributed",
        "name": "Unattributed",
        "kind": "unattributed"
      },
      {
        "id": "shielded",
        "name": "Shielded coinbase, unnamed",
        "kind": "shielded-coinbase"
      }
    ],
    "periods": [
      {
        "period": "2026-09-01",
        "partial": false,
        "blocks": 34405,
        "firstHeight": 3467591,
        "lastHeight": 3501995,
        "groups": [
          {
            "group": "viabtc",
            "blocks": 12650,
            "share": {
              "pct": 36.77,
              "numerator": 12650,
              "denominator": 34405
            },
            "reward": {
              "zat": 1584620818860,
              "zec": "15846.20818860"
            },
            "fees": {
              "zat": 3370818860,
              "zec": "33.70818860"
            }
          },
          {
            "group": "foundry",
            "blocks": 4858,
            "share": {
              "pct": 14.12,
              "numerator": 4858,
              "denominator": 34405
            },
            "reward": {
              "zat": 608850277380,
              "zec": "6088.50277380"
            },
            "fees": {
              "zat": 1600277380,
              "zec": "16.00277380"
            }
          },
          {
            "group": "f2pool",
            "blocks": 5368,
            "share": {
              "pct": 15.6,
              "numerator": 5368,
              "denominator": 34405
            },
            "reward": {
              "zat": 672921562078,
              "zec": "6729.21562078"
            },
            "fees": {
              "zat": 1921562078,
              "zec": "19.21562078"
            }
          },
          {
            "group": "luxor",
            "blocks": 4744,
            "share": {
              "pct": 13.79,
              "numerator": 4744,
              "denominator": 34405
            },
            "reward": {
              "zat": 594899000820,
              "zec": "5948.99000820"
            },
            "fees": {
              "zat": 1899000820,
              "zec": "18.99000820"
            }
          },
          {
            "group": "2miners",
            "blocks": 2038,
            "share": {
              "pct": 5.92,
              "numerator": 2038,
              "denominator": 34405
            },
            "reward": {
              "zat": 255146027602,
              "zec": "2551.46027602"
            },
            "fees": {
              "zat": 396027602,
              "zec": "3.96027602"
            }
          },
          {
            "group": "antpool",
            "blocks": 1247,
            "share": {
              "pct": 3.62,
              "numerator": 1247,
              "denominator": 34405
            },
            "reward": {
              "zat": 156389408768,
              "zec": "1563.89408768"
            },
            "fees": {
              "zat": 514408768,
              "zec": "5.14408768"
            }
          },
          {
            "group": "kupool",
            "blocks": 606,
            "share": {
              "pct": 1.76,
              "numerator": 606,
              "denominator": 34405
            },
            "reward": {
              "zat": 75979577009,
              "zec": "759.79577009"
            },
            "fees": {
              "zat": 229577009,
              "zec": "2.29577009"
            }
          },
          {
            "group": "kryptex",
            "blocks": 320,
            "share": {
              "pct": 0.93,
              "numerator": 320,
              "denominator": 34405
            },
            "reward": {
              "zat": 40126769342,
              "zec": "401.26769342"
            },
            "fees": {
              "zat": 126769342,
              "zec": "1.26769342"
            }
          },
          {
            "group": "nicehash",
            "blocks": 153,
            "share": {
              "pct": 0.44,
              "numerator": 153,
              "denominator": 34405
            },
            "reward": {
              "zat": 18841177218,
              "zec": "188.41177218"
            },
            "fees": {
              "zat": 73965384,
              "zec": "0.73965384"
            }
          },
          {
            "group": "mining-dutch",
            "blocks": 87,
            "share": {
              "pct": 0.25,
              "numerator": 87,
              "denominator": 34405
            },
            "reward": {
              "zat": 10907172863,
              "zec": "109.07172863"
            },
            "fees": {
              "zat": 32172863,
              "zec": "0.32172863"
            }
          },
          {
            "group": "zec-mining-pool",
            "blocks": 57,
            "share": {
              "pct": 0.17,
              "numerator": 57,
              "denominator": 34405
            },
            "reward": {
              "zat": 7144896308,
              "zec": "71.44896308"
            },
            "fees": {
              "zat": 19896308,
              "zec": "0.19896308"
            },
            "shieldedBlocks": 38
          },
          {
            "group": "sluicey",
            "blocks": 1525,
            "share": {
              "pct": 4.43,
              "numerator": 1525,
              "denominator": 34405
            },
            "reward": {
              "zat": 191111678505,
              "zec": "1911.11678505"
            },
            "fees": {
              "zat": 486678505,
              "zec": "4.86678505"
            },
            "shieldedBlocks": 1525
          },
          {
            "group": "unattributed",
            "blocks": 752,
            "share": {
              "pct": 2.19,
              "numerator": 752,
              "denominator": 34405
            },
            "reward": {
              "zat": 94238928609,
              "zec": "942.38928609"
            },
            "fees": {
              "zat": 256461857,
              "zec": "2.56461857"
            }
          }
        ],
        "majority": {
          "pools": 2,
          "poolsBlocks": 18018,
          "top1Blocks": 12650,
          "top3Blocks": 22876,
          "reviewedBlocks": 33653
        }
      },
      {
        "period": "2026-10-01",
        "partial": false,
        "blocks": 35551,
        "firstHeight": 3501996,
        "lastHeight": 3537546,
        "groups": [
          {
            "group": "viabtc",
            "blocks": 11826,
            "share": {
              "pct": 33.26,
              "numerator": 11826,
              "denominator": 35551
            },
            "reward": {
              "zat": 1479804187847,
              "zec": "14798.04187847"
            },
            "fees": {
              "zat": 1554187847,
              "zec": "15.54187847"
            }
          },
          {
            "group": "foundry",
            "blocks": 5939,
            "share": {
              "pct": 16.71,
              "numerator": 5939,
              "denominator": 35551
            },
            "reward": {
              "zat": 743722491813,
              "zec": "7437.22491813"
            },
            "fees": {
              "zat": 1347491813,
              "zec": "13.47491813"
            }
          },
          {
            "group": "f2pool",
            "blocks": 5473,
            "share": {
              "pct": 15.39,
              "numerator": 5473,
              "denominator": 35551
            },
            "reward": {
              "zat": 685182497615,
              "zec": "6851.82497615"
            },
            "fees": {
              "zat": 1057497615,
              "zec": "10.57497615"
            }
          },
          {
            "group": "luxor",
            "blocks": 4745,
            "share": {
              "pct": 13.35,
              "numerator": 4745,
              "denominator": 35551
            },
            "reward": {
              "zat": 594085151816,
              "zec": "5940.85151816"
            },
            "fees": {
              "zat": 960151816,
              "zec": "9.60151816"
            }
          },
          {
            "group": "2miners",
            "blocks": 2105,
            "share": {
              "pct": 5.92,
              "numerator": 2105,
              "denominator": 35551
            },
            "reward": {
              "zat": 263365989603,
              "zec": "2633.65989603"
            },
            "fees": {
              "zat": 240989603,
              "zec": "2.40989603"
            }
          },
          {
            "group": "antpool",
            "blocks": 1937,
            "share": {
              "pct": 5.45,
              "numerator": 1937,
              "denominator": 35551
            },
            "reward": {
              "zat": 242457966953,
              "zec": "2424.57966953"
            },
            "fees": {
              "zat": 332966953,
              "zec": "3.32966953"
            }
          },
          {
            "group": "kupool",
            "blocks": 574,
            "share": {
              "pct": 1.61,
              "numerator": 574,
              "denominator": 35551
            },
            "reward": {
              "zat": 71853490303,
              "zec": "718.53490303"
            },
            "fees": {
              "zat": 103490303,
              "zec": "1.03490303"
            }
          },
          {
            "group": "kryptex",
            "blocks": 344,
            "share": {
              "pct": 0.97,
              "numerator": 344,
              "denominator": 35551
            },
            "reward": {
              "zat": 43098845795,
              "zec": "430.98845795"
            },
            "fees": {
              "zat": 98845795,
              "zec": "0.98845795"
            }
          },
          {
            "group": "nicehash",
            "blocks": 129,
            "share": {
              "pct": 0.36,
              "numerator": 129,
              "denominator": 35551
            },
            "reward": {
              "zat": 15690319242,
              "zec": "156.90319242"
            },
            "fees": {
              "zat": 50586738,
              "zec": "0.50586738"
            }
          },
          {
            "group": "mining-dutch",
            "blocks": 99,
            "share": {
              "pct": 0.28,
              "numerator": 99,
              "denominator": 35551
            },
            "reward": {
              "zat": 12386465109,
              "zec": "123.86465109"
            },
            "fees": {
              "zat": 11465109,
              "zec": "0.11465109"
            }
          },
          {
            "group": "zec-mining-pool",
            "blocks": 191,
            "share": {
              "pct": 0.54,
              "numerator": 191,
              "denominator": 35551
            },
            "reward": {
              "zat": 23909961569,
              "zec": "239.09961569"
            },
            "fees": {
              "zat": 34961569,
              "zec": "0.34961569"
            },
            "shieldedBlocks": 191
          },
          {
            "group": "sluicey",
            "blocks": 1500,
            "share": {
              "pct": 4.22,
              "numerator": 1500,
              "denominator": 35551
            },
            "reward": {
              "zat": 187739721562,
              "zec": "1877.39721562"
            },
            "fees": {
              "zat": 239721562,
              "zec": "2.39721562"
            },
            "shieldedBlocks": 1500
          },
          {
            "group": "unattributed",
            "blocks": 688,
            "share": {
              "pct": 1.94,
              "numerator": 688,
              "denominator": 35551
            },
            "reward": {
              "zat": 86064858802,
              "zec": "860.64858802"
            },
            "fees": {
              "zat": 121550644,
              "zec": "1.21550644"
            }
          },
          {
            "group": "shielded",
            "blocks": 1,
            "share": {
              "pct": 0,
              "numerator": 1,
              "denominator": 35551
            },
            "reward": {
              "zat": 125140650,
              "zec": "1.25140650"
            },
            "fees": {
              "zat": 140650,
              "zec": "0.00140650"
            }
          }
        ],
        "majority": {
          "pools": 3,
          "poolsBlocks": 23238,
          "top1Blocks": 11826,
          "top3Blocks": 23238,
          "reviewedBlocks": 34862
        }
      },
      {
        "period": "2026-11-01",
        "partial": false,
        "blocks": 91697,
        "firstHeight": 3537547,
        "lastHeight": 3629243,
        "groups": [
          {
            "group": "viabtc",
            "blocks": 28909,
            "share": {
              "pct": 31.53,
              "numerator": 28909,
              "denominator": 91697
            },
            "reward": {
              "zat": 1365770722777,
              "zec": "13657.70722777"
            },
            "fees": {
              "zat": 562353469,
              "zec": "5.62353469"
            }
          },
          {
            "group": "foundry",
            "blocks": 18654,
            "share": {
              "pct": 20.34,
              "numerator": 18654,
              "denominator": 91697
            },
            "reward": {
              "zat": 857962871897,
              "zec": "8579.62871897"
            },
            "fees": {
              "zat": 629514973,
              "zec": "6.29514973"
            }
          },
          {
            "group": "f2pool",
            "blocks": 13650,
            "share": {
              "pct": 14.89,
              "numerator": 13650,
              "denominator": 91697
            },
            "reward": {
              "zat": 644644063030,
              "zec": "6446.44063030"
            },
            "fees": {
              "zat": 477379370,
              "zec": "4.77379370"
            }
          },
          {
            "group": "luxor",
            "blocks": 11959,
            "share": {
              "pct": 13.04,
              "numerator": 11959,
              "denominator": 91697
            },
            "reward": {
              "zat": 568653431446,
              "zec": "5686.53431446"
            },
            "fees": {
              "zat": 528416618,
              "zec": "5.28416618"
            }
          },
          {
            "group": "2miners",
            "blocks": 4511,
            "share": {
              "pct": 4.92,
              "numerator": 4511,
              "denominator": 91697
            },
            "reward": {
              "zat": 214093266025,
              "zec": "2140.93266025"
            },
            "fees": {
              "zat": 218260425,
              "zec": "2.18260425"
            }
          },
          {
            "group": "antpool",
            "blocks": 5136,
            "share": {
              "pct": 5.6,
              "numerator": 5136,
              "denominator": 91697
            },
            "reward": {
              "zat": 242169626230,
              "zec": "2421.69626230"
            },
            "fees": {
              "zat": 169619830,
              "zec": "1.69619830"
            }
          },
          {
            "group": "kupool",
            "blocks": 1161,
            "share": {
              "pct": 1.27,
              "numerator": 1161,
              "denominator": 91697
            },
            "reward": {
              "zat": 55011654626,
              "zec": "550.11654626"
            },
            "fees": {
              "zat": 53319850,
              "zec": "0.53319850"
            }
          },
          {
            "group": "kryptex",
            "blocks": 802,
            "share": {
              "pct": 0.87,
              "numerator": 802,
              "denominator": 91697
            },
            "reward": {
              "zat": 37640736329,
              "zec": "376.40736329"
            },
            "fees": {
              "zat": 57401993,
              "zec": "0.57401993"
            }
          },
          {
            "group": "nicehash",
            "blocks": 163,
            "share": {
              "pct": 0.18,
              "numerator": 163,
              "denominator": 91697
            },
            "reward": {
              "zat": 7564201391,
              "zec": "75.64201391"
            },
            "fees": {
              "zat": 6478860,
              "zec": "0.06478860"
            }
          },
          {
            "group": "mining-dutch",
            "blocks": 199,
            "share": {
              "pct": 0.22,
              "numerator": 199,
              "denominator": 91697
            },
            "reward": {
              "zat": 10130625530,
              "zec": "101.30625530"
            },
            "fees": {
              "zat": 5625294,
              "zec": "0.05625294"
            }
          },
          {
            "group": "zec-mining-pool",
            "blocks": 1394,
            "share": {
              "pct": 1.52,
              "numerator": 1394,
              "denominator": 91697
            },
            "reward": {
              "zat": 63804558900,
              "zec": "638.04558900"
            },
            "fees": {
              "zat": 54557132,
              "zec": "0.54557132"
            },
            "shieldedBlocks": 1394
          },
          {
            "group": "sluicey",
            "blocks": 3882,
            "share": {
              "pct": 4.23,
              "numerator": 3882,
              "denominator": 91697
            },
            "reward": {
              "zat": 182479176221,
              "zec": "1824.79176221"
            },
            "fees": {
              "zat": 145838041,
              "zec": "1.45838041"
            },
            "shieldedBlocks": 3882
          },
          {
            "group": "unattributed",
            "blocks": 1270,
            "share": {
              "pct": 1.38,
              "numerator": 1270,
              "denominator": 91697
            },
            "reward": {
              "zat": 61181235705,
              "zec": "611.81235705"
            },
            "fees": {
              "zat": 31599458,
              "zec": "0.31599458"
            }
          },
          {
            "group": "shielded",
            "blocks": 7,
            "share": {
              "pct": 0.01,
              "numerator": 7,
              "denominator": 91697
            },
            "reward": {
              "zat": 291801224,
              "zec": "2.91801224"
            },
            "fees": {
              "zat": 134548,
              "zec": "0.00134548"
            }
          }
        ],
        "majority": {
          "pools": 2,
          "poolsBlocks": 47563,
          "top1Blocks": 28909,
          "top3Blocks": 61213,
          "reviewedBlocks": 90420
        }
      }
    ]
  },
  "unknowns": {},
  "asOf": 1796327970
}`,
      notes: [
        "The example response is abridged to its last three months and the groups that mined in them.",
        "Each share is of every block in that period. The running period holds today and says so with `partial`.",
        "A shielded coinbase's reward and fees are stated: its payee is not public, its amount is (ZIP 213).",
        "The `shielded` group holds only the shielded coinbases no pool's marker names; a pool's cell holds its own, as `shieldedBlocks`.",
      ],
      toolNotes: [],
    },
    {
      id: "mining-pools-arrival",
      method: "GET",
      path: "/v1/analytics/mining-pools/arrival",
      title: "Block age on arrival, by mining pool",
      description:
        "Block age on arrival by pool: median and 90th-percentile seconds from header time to our node storing it, per UTC day and window.",
      params: [
        {
          name: "window",
          kind: "query",
          type: "7d | 30d | 90d",
          required: false,
          description: "The last 7, 30 or 90 UTC days, today included. Default 30d.",
          example: "7d",
        },
      ],
      exampleResponse: `{
  "query": {
    "window": "7d"
  },
  "coverage": {
    "status": "partial",
    "notes": [
      "The newest day holds today and is still running."
    ]
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/charts/block-arrival-age"
  },
  "basis": "A block's age on arrival is the time from its own header timestamp to the moment this explorer's follower first stored it. It adds up the miner's timestamp lag (a miner stamps a template and keeps mining on it without moving the time forward), the network's propagation to our node, and our own poll and store latency (about 5 to 10 seconds), less any error between the two clocks. Mostly the first differs by pool, though propagation can too, and the figure cannot separate them. A negative age is a miner's clock ahead of ours and is kept as measured. A block stored more than \`lateSeconds\` after its header time, almost always our own outage (a node swap, a restart), is left out of the percentiles, counted in \`late\`. Percentiles are nearest-rank whole seconds over a group's measured blocks, null below \`minBlocks\`; they do not add or average across days. A pool is this explorer's reviewed label on payout addresses, or its own reviewed marker on a shielded coinbase; every other block is \`unattributed\`. Days are UTC by header timestamp.",
  "data": {
    "recordingSince": "2026-05-04",
    "lateSeconds": 600,
    "minBlocks": 10,
    "window": {
      "key": "7d",
      "fromDay": "2026-07-06",
      "toDay": "2026-07-12",
      "computedAt": 1783875480,
      "groups": [
        {
          "group": "all",
          "name": "All blocks",
          "blocks": 7733,
          "measured": 7707,
          "late": 26,
          "unstamped": 0,
          "p50Seconds": 18,
          "p90Seconds": 46
        },
        {
          "group": "viabtc",
          "name": "ViaBTC",
          "blocks": 2213,
          "measured": 2200,
          "late": 13,
          "unstamped": 0,
          "p50Seconds": 17,
          "p90Seconds": 41
        },
        {
          "group": "kupool",
          "name": "KuPool",
          "blocks": 268,
          "measured": 267,
          "late": 1,
          "unstamped": 0,
          "p50Seconds": -1,
          "p90Seconds": 10
        },
        {
          "group": "nicehash",
          "name": "NiceHash",
          "blocks": 20,
          "measured": 20,
          "late": 0,
          "unstamped": 0,
          "p50Seconds": 14,
          "p90Seconds": 26
        }
      ]
    },
    "days": [
      {
        "day": "2026-07-12",
        "partial": true,
        "groups": [
          {
            "group": "all",
            "name": "All blocks",
            "blocks": 815,
            "measured": 814,
            "late": 1,
            "unstamped": 0,
            "p50Seconds": 18,
            "p90Seconds": 49
          },
          {
            "group": "viabtc",
            "name": "ViaBTC",
            "blocks": 233,
            "measured": 233,
            "late": 0,
            "unstamped": 0,
            "p50Seconds": 18,
            "p90Seconds": 45
          },
          {
            "group": "kupool",
            "name": "KuPool",
            "blocks": 28,
            "measured": 28,
            "late": 0,
            "unstamped": 0,
            "p50Seconds": -1,
            "p90Seconds": 7
          },
          {
            "group": "nicehash",
            "name": "NiceHash",
            "blocks": 2,
            "measured": 2,
            "late": 0,
            "unstamped": 0,
            "p50Seconds": null,
            "p90Seconds": null
          }
        ]
      }
    ]
  },
  "unknowns": {
    "data.days.0.groups.3.p50Seconds": "unmeasured",
    "data.days.0.groups.3.p90Seconds": "unmeasured"
  },
  "asOf": 1783875480
}`,
      notes: [
        "The example response is abridged to four groups and the newest day.",
        "An age adds up the miner's timestamp lag, propagation to our node and our own 5 to 10 seconds of poll and store latency, less any error between the clocks. It is not a clock-skew measurement; mostly the miner's lag differs by pool, though propagation can too, and the figure cannot separate them.",
        "A negative age is a miner's clock ahead of ours, kept as measured. A block stored more than `lateSeconds` after its header time, almost always our outage, is left out of the percentiles and counted in `late`.",
        "Percentiles are nearest-rank whole seconds, null with reason `unmeasured` below `minBlocks` measured blocks. They do not add or average: a window's figures are computed over its own blocks.",
        "Recording began on `recordingSince`: the follower stamps blocks as it stores them, and blocks written by the backfiller carry no stamp (`unstamped`).",
      ],
      toolNotes: ["Not clock skew: the miner's lag plus propagation. Percentiles never combine."],
    },
    {
      id: "nsm",
      method: "GET",
      path: "/v1/analytics/nsm",
      title: "The NSM: fees in, and its balance",
      description:
        "From NU7: the fees moved into the Network Sustainability Mechanism (60%) and kept by miners, the ZEC issued net of it, per day and over the window, and the NSM balance now.",
      params: [
        {
          name: "window",
          kind: "query",
          type: "7d | 30d | 90d | 1y | all",
          required: false,
          description:
            "The last 7, 30, 90 or 365 UTC days, today included, or `all` of history. Default 30d.",
          example: "7d",
        },
      ],
      exampleResponse: `{
  "query": {
    "window": "7d"
  },
  "coverage": {
    "status": "complete",
    "notes": [
      "The window opens before NU7; it is summed from 2026-11-06."
    ]
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/miners"
  },
  "basis": "From NU7 (ZIP 235) each block moves floor(6 × fees / 10) of its fees into the NSM (Network Sustainability Mechanism) and leaves the rest to the miner, summed per UTC day over every block whatever its coinbase: a block's fee total is public. The balance is the node's own figure at \`balance.height\`. It is larger than the fees because the node opened the NSM at NU7 with the miner subsidy never claimed since genesis (\`carriedIn\`); \`fromFees\` is the rest, every block's fee share from NU7 to that height. No reissuance has left the balance yet. From NU8 (block 3,685,000) the balance also holds ZIP 233 removals, not counted here, so \`carriedIn\` is null from then on while \`fromFees\` stays exact. \`issued\` is the scheduled subsidy the same blocks issued, funding streams included, and \`issuedNetOfNsm\` is \`issued\` less what the NSM took: null for a window reaching NU8. \`toNsmValueUsd\` and \`toMinersValueUsd\` value each closed UTC day at that day's stored close and today at the live price. Windows are the last 7, 30, 90 or 365 UTC days, today unfinished, or all of history.",
  "data": {
    "activationHeight": 3543405,
    "activationDay": "2026-11-06",
    "feeSplitPct": {
      "nsm": 60,
      "miners": 40
    },
    "balance": {
      "height": 3552857,
      "amount": {
        "zat": 37088183318,
        "zec": "370.88183318"
      },
      "carriedIn": {
        "zat": 36858445520,
        "zec": "368.58445520"
      },
      "fromFees": {
        "zat": 229737798,
        "zec": "2.29737798"
      }
    },
    "window": {
      "key": "7d",
      "fromDay": "2026-11-06",
      "toDay": "2026-11-08",
      "sinceActivation": true,
      "blocks": 9452,
      "fees": {
        "zat": 382703186,
        "zec": "3.82703186"
      },
      "toNsm": {
        "zat": 229621439,
        "zec": "2.29621439"
      },
      "toMiners": {
        "zat": 153081747,
        "zec": "1.53081747"
      },
      "issued": {
        "zat": 492291663516,
        "zec": "4922.91663516"
      },
      "issuedNetOfNsm": {
        "zat": 492062042077,
        "zec": "4920.62042077"
      },
      "toNsmValueUsd": {
        "usd": 2930.67,
        "floor": false
      },
      "toMinersValueUsd": {
        "usd": 1953.79,
        "floor": false
      }
    },
    "days": [
      {
        "day": "2026-11-06",
        "partial": false,
        "blocks": 2923,
        "fees": {
          "zat": 147770581,
          "zec": "1.47770581"
        },
        "toNsm": {
          "zat": 88662173,
          "zec": "0.88662173"
        },
        "toMiners": {
          "zat": 59108408,
          "zec": "0.59108408"
        },
        "issued": {
          "zat": 152239582359,
          "zec": "1522.39582359"
        },
        "issuedNetOfNsm": {
          "zat": 152150920186,
          "zec": "1521.50920186"
        },
        "usdClose": 1320.165771484375
      },
      {
        "day": "2026-11-07",
        "partial": false,
        "blocks": 3443,
        "fees": {
          "zat": 124063876,
          "zec": "1.24063876"
        },
        "toNsm": {
          "zat": 74438170,
          "zec": "0.74438170"
        },
        "toMiners": {
          "zat": 49625706,
          "zec": "0.49625706"
        },
        "issued": {
          "zat": 179322915519,
          "zec": "1793.22915519"
        },
        "issuedNetOfNsm": {
          "zat": 179248477349,
          "zec": "1792.48477349"
        },
        "usdClose": 1260.21044921875
      },
      {
        "day": "2026-11-08",
        "partial": true,
        "blocks": 3086,
        "fees": {
          "zat": 110868729,
          "zec": "1.10868729"
        },
        "toNsm": {
          "zat": 66521096,
          "zec": "0.66521096"
        },
        "toMiners": {
          "zat": 44347633,
          "zec": "0.44347633"
        },
        "issued": {
          "zat": 160729165638,
          "zec": "1607.29165638"
        },
        "issuedNetOfNsm": {
          "zat": 160662644542,
          "zec": "1606.62644542"
        },
        "usdClose": null
      }
    ]
  },
  "unknowns": {
    "data.days.2.usdClose": "nonexistent"
  },
  "asOf": 1794173058
}`,
      notes: [
        "The balance is the node's own figure. It is larger than the fees because the node opened the NSM at NU7 with the miner subsidy never claimed since genesis: `carriedIn`. `fromFees` is every block's fee share from NU7 to `balance.height`.",
        "A window that opens before NU7 is summed from activation and says so.",
      ],
      toolNotes: [
        "Until NU8: balance = carriedIn (subsidy carried in at NU7) + fromFees.",
        "`issued`: the blocks' scheduled subsidy; `issuedNetOfNsm` = issued − toNsm until NU8.",
      ],
    },
  ],
};
