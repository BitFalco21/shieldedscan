import type { ApiGroup } from "../types";

export const SUPPLY_GROUP: ApiGroup = {
  id: "supply",
  label: "Supply & pools",
  endpoints: [
    {
      id: "supply",
      method: "GET",
      path: "/v1/supply",
      title: "The value-pool supply accounting",
      description:
        "Every ZEC in its value pools: the four shielded pools, transparent, and the lockboxes (NU6's and NU8's FDLDF), whose ZEC cannot circulate. From NU7, `nsmZat` is ZEC in the NSM balance (ZIP 235), in no pool, and Sprout is unspendable (ZIP 2003). Pools plus `nsmZat` sum to `minedZat`; `heightReadAt` is the block read.",
      params: [],
      exampleResponse: `{
  "heightReadAt": 3429381,
  "maxSupplyZat": 2100000000000000,
  "minedZat": 1610764103561234,
  "unminedZat": 489235896438766,
  "nsmZat": 0,
  "shieldedZat": 43960212983561,
  "shieldedZatExcludes": ["lockbox"],
  "pools": [
    { "pool": "transparent", "balanceZat": 1560003890577673, "shielded": false, "spendable": true, "shareOfShielded": null },
    { "pool": "orchard", "balanceZat": 36121002983561, "shielded": true, "spendable": true,
      "shareOfShielded": { "pct": 82.17, "numerator": 36121002983561, "denominator": 43960212983561 } },
    { "pool": "lockbox", "balanceZat": 6800000000000, "shielded": false, "spendable": false, "shareOfShielded": null }
  ],
  "partitionComplete": true,
  "asOf": 1753795200
}`,
    },
    {
      id: "circulating",
      method: "GET",
      path: "/v1/supply/circulating",
      title: "Circulating supply, aggregator-ready",
      description:
        "A bare ZEC decimal over plain text by default — the format CoinGecko-style aggregators consume. `?format=json` returns the structured form, which names what the figure excludes rather than implying it: the lockboxes, and from NU7 the Sprout pool, are mined but unspendable, and the NSM balance is in no pool, so none of them circulates.",
      params: [
        {
          name: "format",
          kind: "query",
          type: '"json"',
          required: false,
          description: "Omit for a plain text number; `json` for the structured envelope.",
          example: "json",
        },
      ],
      exampleResponse: `{
  "circulatingZat": 1684825182604480,
  "circulatingZec": "16848251.82604480",
  "heightReadAt": 3429543,
  "excludes": ["lockbox", "nsm"],
  "asOf": 1753795200
}`,
      notes: [
        "Without `format=json` the body is just the decimal — e.g. `16848251.82604480` — with all eight places, zatoshi-exact.",
      ],
    },
    {
      id: "post-quantum",
      method: "GET",
      path: "/v1/post-quantum",
      title: "Post-quantum totals",
      description:
        "ZEC in post-quantum coins (ZIP 273, NU8), spendable only with a Bonsai signature: `unspentZat` in `unspentOutputs` outputs at `fundedAddresses` addresses; `addressesEverPaid` and `spends` since NU8. Index tip `heightReadAt`; part of the transparent pool.",
      params: [],
      exampleResponse: `{
  "heightReadAt": 3689282,
  "unspentZat": 3712651831,
  "unspentOutputs": 48,
  "fundedAddresses": 33,
  "addressesEverPaid": 60,
  "spends": 108,
  "asOf": 1797590400
}`,
    },
    {
      id: "analytics-quantum",
      method: "GET",
      path: "/v1/analytics/quantum",
      title: "Quantum readiness",
      description:
        "Transparent ZEC split by whether its public key is on chain, that share each day, post-quantum coins since NU8, and what a post-quantum spend costs.",
      params: [],
      exampleResponse: `{
  "query": {},
  "coverage": {
    "status": "complete",
    "notes": []
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/api-docs#analytics-quantum"
  },
  "basis": "keyStatus splits the transparent pool at one block into four parts that add up to the node's transparent pool to the zatoshi: addresses that have spent (a transparent spend puts the public key on chain; for a P2SH address, the key or the script), addresses never spent from (no spend has shown their key), other scripts with no address (bare keys and multisig carry the key in the script itself, so it is on chain by construction; OP_RETURN holds nothing spendable) and post-quantum outputs. keyOnChain is a floor: a spend of exactly zero is not seen. Counted by address, not by owner. keyShareHistory is the key-on-chain share at the last read of each UTC day, recorded from its first day, with no row for a day not read; nothing before it is reconstructed. postQuantum is read from the index at its tip; daysSinceNu8 counts NU8's activation day (nu8Timestamp) as day 1; points[].at is a bucket's start and balance the balance at its close, hourly while NU8 is under 14 days old and daily after. spendCost compares non-coinbase transparent transactions with one input and one or two outputs, split by whether the input is post-quantum, over blocks fromHeight to toHeight (since NU8 while that is under 30 days, the trailing 30 days after), as computed at computedAt.",
  "data": {
    "keyStatus": {
      "height": 3693877,
      "timestamp": 1797700007,
      "transparentPool": {
        "zat": 1210576055817809,
        "zec": "12105760.55817809"
      },
      "keyOnChain": {
        "value": {
          "zat": 672302713871580,
          "zec": "6723027.13871580"
        },
        "share": {
          "pct": 55.5358,
          "numerator": 672302713871580,
          "denominator": 1210576055817809
        },
        "addresses": 286760
      },
      "neverSpent": {
        "value": {
          "zat": 538181599335285,
          "zec": "5381815.99335285"
        },
        "share": {
          "pct": 44.4567,
          "numerator": 538181599335285,
          "denominator": 1210576055817809
        },
        "addresses": 575946
      },
      "otherScripts": {
        "value": {
          "zat": 78848930143,
          "zec": "788.48930143"
        },
        "share": {
          "pct": 0.0065,
          "numerator": 78848930143,
          "denominator": 1210576055817809
        },
        "addresses": null
      },
      "postQuantum": {
        "value": {
          "zat": 12893680801,
          "zec": "128.93680801"
        },
        "share": {
          "pct": 0.0011,
          "numerator": 12893680801,
          "denominator": 1210576055817809
        },
        "addresses": 58
      }
    },
    "keyShareHistory": {
      "recordingFrom": "2026-12-19",
      "points": [
        {
          "day": "2026-12-19",
          "height": 3693877,
          "keyOnChainShare": {
            "pct": 55.5358,
            "numerator": 672302713871580,
            "denominator": 1210576055817809
          }
        }
      ]
    },
    "postQuantum": {
      "height": 3693877,
      "timestamp": 1797700007,
      "balance": {
        "zat": 12893680801,
        "zec": "128.93680801"
      },
      "fundedAddresses": 58,
      "spends": 242,
      "nu8Height": 3685000,
      "nu8Timestamp": 1797478390,
      "daysSinceNu8": 3,
      "grain": "hour",
      "points": [
        {
          "at": 1797476400,
          "balance": {
            "zat": 127190256,
            "zec": "1.27190256"
          }
        },
        {
          "at": 1797480000,
          "balance": {
            "zat": 249908578,
            "zec": "2.49908578"
          }
        },
        {
          "at": 1797699600,
          "balance": {
            "zat": 12893680801,
            "zec": "128.93680801"
          }
        }
      ]
    },
    "spendCost": {
      "fromHeight": 3685000,
      "toHeight": 3693877,
      "window": "since-nu8",
      "computedAt": 1797700200,
      "postQuantum": {
        "spends": 40,
        "medianBytes": 8034,
        "medianFee": {
          "zat": 10000,
          "zec": "0.00010000"
        }
      },
      "legacy": {
        "spends": 4131,
        "medianBytes": 240,
        "medianFee": {
          "zat": 10000,
          "zec": "0.00010000"
        }
      },
      "sizeMultiple": 33.5,
      "transactions": {
        "pct": 1.6941,
        "numerator": 356,
        "denominator": 21014
      },
      "bytes": {
        "pct": 5.1502,
        "numerator": 3893540,
        "denominator": 75599897
      }
    }
  },
  "unknowns": {
    "data.keyStatus.otherScripts.addresses": "nonexistent"
  },
  "asOf": 1797700260
}`,
      notes: [
        "`keyStatus`'s four parts add up to the node's transparent pool at `height`, to the zatoshi. A transparent spend puts the public key on chain (for a P2SH address, the key or the script), so `keyOnChain` is at least what it says: a zero-value spend is not seen. Bare keys and multisig carry the key in the script itself. Counted by address, not by owner.",
        "`keyShareHistory` is the share at the last read of each UTC day, recorded from `recordingFrom`; nothing before it is reconstructed. `postQuantum.daysSinceNu8` counts the activation day (`nu8Timestamp`) as day 1. `postQuantum.points[].at` is a bucket's start and `balance` the balance at its close; shortened here, the response carries every hour since NU8 (every day once NU8 is 14 days old).",
        "`spendCost` compares non-coinbase transparent transactions with one input and one or two outputs, split by whether the input is post-quantum, over `fromHeight` to `toHeight`: since NU8 while that is under 30 days, then the trailing 30 days. Recomputed hourly; `computedAt` dates it.",
      ],
      toolNotes: [
        "keyStatus parts sum to the transparent pool; keyOnChain is a floor, counted by address, not owner: say the public key is on chain.",
      ],
    },
  ],
};
