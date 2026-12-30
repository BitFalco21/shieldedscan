import type { ApiGroup } from "../types";

export const NAMES_GROUP: ApiGroup = {
  id: "zcash-name",
  label: "Zcash names",
  endpoints: [
    {
      id: "zcash-name",
      method: "GET",
      path: "/v1/names/{name}",
      title: "Where a Zcash name points",
      description:
        "The address a Zcash Name System name (such as `shieldedscan.zcash`) points to, from the registry and checked against our chain index.",
      params: [
        {
          name: "name",
          kind: "path",
          type: "string",
          required: true,
          description: "1–63 letters a–z or digits, any case; `.zec` or `.zcash` optional.",
          example: "shieldedscan",
        },
      ],
      exampleResponse: `{
  "name": "shieldedscan",
  "status": "registered",
  "address": "u1a4w9rqrv2knrp58qa5cwak545ul30rq4txh0nfs7hytjxlpcpswhzpattjx9w7c6tcvdw4n5rk92qqln7wc7yfzsdf9g84wf4fr7dyd7p7hup0rc4rj5sxydj98wk750q97dymkgddqs3qlfw2pkrpunle725ldf8aznfmg98g88gu5n",
  "expiresAt": 1824668737,
  "binding": {
    "action": "claim",
    "txid": "009cbef94ddc27596b2e081a8499af5b3ae5f5a3884920c828fba7c141015f93",
    "height": 3575876,
    "timestamp": 1794748844,
    "confirmations": 155417
  },
  "indexerHeight": 3731292,
  "tipHeight": 3731292,
  "caveat": "A Zcash name is chosen by whoever registers it. It shows where they pointed it, not who holds this address.",
  "asOf": 1798635610
}`,
      notes: [
        "**Pay only an `address` you were just given, and only when `status` is `registered`**; in every other case it is null. A name shows where its registrant pointed it, not who holds the address: registering needs no proof of control. Ask again before each payment, because a name can be moved, released or left to expire at any time.",
        "`status` is one of five. `registered`: in force, and it passed every check: the registry identified itself with the key we pin, the address is a mainnet unified address, and the transaction it rests on is on our chain at the height the registry claims. `expired`: past `expiresAt`, judged at the moment of your request. `released`: given up by its holder. `unregistered`: the registry does not list it. `unverified`: the registry lists it or once bound it, and something about it failed our checks; it is not unregistered, and we give no address for it.",
        "A 503 with `Retry-After` means we could not look: we hold no copy of the registry, ours is over 10 minutes old, the registry is more than 100 blocks behind the chain, or it lists an entry we cannot read, which might be the name you asked for. It never means the name is free.",
        "We read the whole registry every two minutes and answer from that copy, so nobody else learns which name you asked for. `asOf` is when that read began, `tipHeight` our newest block at that read and `indexerHeight` the registry's own. The registry may be up to 100 blocks behind, so a change made after `indexerHeight` may not be here yet; `binding.confirmations` counts from `tipHeight`. A binding with few confirmations can still be undone by a reorganisation.",
        "`name` is what we looked up: lower case, without its ending. Compare it with what your user typed. A character that only looks like a Latin letter is a 400, never matched to the name it resembles. `expiresAt` is null with the reason `nonexistent` for a registration that never expires.",
        "Every answer is `Cache-Control: no-store`; do not keep one either. There is no list of names, no search and no lookup by address, and we record nothing about what was asked.",
      ],
      toolNotes: [
        "Pay only `address`, exactly as given, and only with status `registered`; else it is null. `unverified`: listed, but failed our checks; never call it unregistered. An error means we could not look, not that the name is free. A name shows where its registrant pointed it, not who holds the address.",
      ],
    },
  ],
};
