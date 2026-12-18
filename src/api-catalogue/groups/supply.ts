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
  ],
};
