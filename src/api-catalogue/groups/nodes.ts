import type { ApiGroup } from "../types";

export const NODES_GROUP: ApiGroup = {
  id: "nodes",
  label: "Network nodes",
  endpoints: [
    {
      id: "nodes-summary",
      method: "GET",
      path: "/v1/nodes",
      title: "The network's listening nodes, counted",
      description:
        "How many Zcash nodes answered our crawler in the last day, how many addresses were ever advertised, IPv6 and Tor counts, countries, network operators, the client, version and protocol mix, and how many of each release are behind the tip.",
      params: [],
      exampleResponse: `{
  "coverage": {
    "status": "floor",
    "notes": [
      "Counts only nodes that accept incoming connections; nodes behind a router cannot be crawled, so the real network is larger."
    ]
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/network"
  },
  "data": {
    "answeringWindowSeconds": 86400,
    "active": 315,
    "answering": 268,
    "full": 47,
    "knownAddresses": 4757,
    "everAnswered": 1157,
    "neverAnswered": 3600,
    "ipv6": {
      "known": 797,
      "answering": 31
    },
    "torKnown": 607,
    "countries": 32,
    "networkOperators": 82,
    "clients": [
      {
        "client": "Zebra",
        "share": {
          "pct": 52.99,
          "numerator": 142,
          "denominator": 268
        }
      },
      {
        "client": "Zakura",
        "share": {
          "pct": 44.4,
          "numerator": 119,
          "denominator": 268
        }
      }
    ],
    "versions": [
      {
        "client": "Zebra",
        "version": "8.0.1",
        "nodes": 64
      },
      {
        "client": "Zakura",
        "version": "1.11.0",
        "nodes": 51
      },
      {
        "client": "Zebra",
        "version": "8.0.0",
        "nodes": 45
      }
    ],
    "protocolVersions": [
      {
        "protocolVersion": 170210,
        "nodes": 218
      },
      {
        "protocolVersion": 170190,
        "nodes": 35
      }
    ],
    "releases": {
      "basis": "floor",
      "behindTipBlocks": 30,
      "minNodes": 3,
      "groups": [
        {
          "client": "Zebra",
          "version": "8.0.1",
          "protocolVersion": 170210,
          "nodes": 64,
          "behindTip": 2,
          "tipUnknown": 0
        },
        {
          "client": "Zakura",
          "version": "1.11.0",
          "protocolVersion": 170210,
          "nodes": 51,
          "behindTip": 2,
          "tipUnknown": 0
        },
        {
          "client": "Zebra",
          "version": "8.0.0",
          "protocolVersion": 170210,
          "nodes": 45,
          "behindTip": 0,
          "tipUnknown": 0
        }
      ]
    },
    "crawls": {
      "count": 6554,
      "firstStartedAt": 1788697919,
      "lastFinishedAt": 1798628241,
      "intervalSeconds": 1515
    }
  },
  "notes": [
    "A node is answering when it completed a handshake with our crawler within answeringWindowSeconds.",
    "A user agent is the node's own claim about its software and is not verified.",
    "releases adds up to answering. behindTip counts nodes more than behindTipBlocks blocks behind our own newest block when they last answered; tipUnknown counts those whose lag we cannot tell, never counted as up to date. Both are null for a release with fewer than minNodes nodes, where they would describe a single node."
  ],
  "unknowns": {},
  "asOf": 1798629485
}`,
      notes: [
        "A crawler only reaches nodes that accept incoming connections, so every count is a lower bound (`coverage.status` is `floor`).",
        "A user agent is the node's own claim about its software and is not verified.",
        "`releases` is the answering nodes now by client, version and protocol version; its groups add up to `answering`. `behindTip` counts nodes more than `behindTipBlocks` blocks behind our own newest block when they last answered, and `tipUnknown` those whose lag we cannot tell. Both are null (`omitted`) for a release with fewer than `minNodes` nodes: there they would describe a single node, which `/v1/nodes/list` shows.",
        "`version` or `protocolVersion` is null (`nonexistent`) where a node declared none we can read. `behindTipBlocks` is null (`unmeasured`) when we hold no recent block to compare with, and `releases` itself is null when it could not be worked out.",
      ],
      toolNotes: [
        "Every count is a lower bound (`floor`); user agents are unverified. `tipUnknown`: lag not known; null under 3 nodes.",
      ],
    },
    {
      id: "nodes-list",
      method: "GET",
      path: "/v1/nodes/list",
      title: "Every answering node",
      description:
        "One row per node that answered in the last day: client, version, protocol version, network, GeoIP location and operator, our ping, and how many of our crawls it answered. `id` is a one-way hash.",
      params: [
        {
          name: "client",
          kind: "query",
          type: "string",
          required: false,
          description:
            "A user-agent family, e.g. Zebra, Zakura, zcashd. An unknown but well-formed one returns an empty page.",
        },
        {
          name: "asn",
          kind: "query",
          type: "integer",
          required: false,
          description: "An autonomous system number.",
        },
        {
          name: "limit",
          kind: "query",
          type: "1–100",
          required: false,
          description: "Page size, default 25.",
        },
        {
          name: "cursor",
          kind: "query",
          type: "string",
          required: false,
          description: "`nextCursor` from the previous page.",
        },
      ],
      exampleResponse: `{
  "coverage": {
    "status": "floor",
    "notes": [
      "Counts only nodes that accept incoming connections; nodes behind a router cannot be crawled, so the real network is larger."
    ]
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/network/nodes"
  },
  "applied": {
    "client": null,
    "asn": null
  },
  "order": "crawls answered as a share of crawls attempted, highest first; ties by id",
  "items": [
    {
      "id": "8d59d7ea1e18",
      "client": "Zakura",
      "version": "1.5.0",
      "protocolVersion": 170190,
      "network": "ipv4",
      "country": "United Kingdom",
      "city": "Bexley",
      "asn": 16276,
      "networkOperator": "OVH SAS",
      "pingMs": 122,
      "crawlsAnswered": {
        "answered": 233,
        "attempted": 233
      },
      "firstSeen": 1790794485,
      "lastAnswered": 1791116420
    },
    {
      "id": "4cc95c6a67eb",
      "client": "Zakura",
      "version": "1.5.0",
      "protocolVersion": 170190,
      "network": "ipv6",
      "country": "United Kingdom",
      "city": "Brentford",
      "asn": 16276,
      "networkOperator": "OVH SAS",
      "pingMs": 122,
      "crawlsAnswered": {
        "answered": 230,
        "attempted": 230
      },
      "firstSeen": 1790797851,
      "lastAnswered": 1791116640
    }
  ],
  "nextCursor": "MTAwMDB8MDVlYjY1MjFlM2U0",
  "prevCursor": null,
  "notes": [
    "id is a one-way hash; no address is published.",
    "pingMs is a handshake round trip from our crawler in Vienna — a fact about that path, not about the node.",
    "crawlsAnswered mostly reflects whether the node had a free connection slot when our crawler called (busy nodes turn new connections away while full); it is not a reliability score.",
    "country, city and network operator are GeoIP's claim about the address, not a measurement."
  ],
  "asOf": 1791117394
}`,
      notes: [
        "`crawlsAnswered` mostly reflects whether the node accepted our crawler's connection; it is not a reliability score.",
        "`pingMs` is measured from our crawler in Vienna and describes that path, not the node.",
      ],
      toolNotes: ["`crawlsAnswered` is not a reliability score."],
    },
    {
      id: "nodes-geography",
      method: "GET",
      path: "/v1/nodes/geography",
      title: "Where the nodes are",
      description:
        "Answering nodes by country, and on a 1° grid with each cell's modal city, country and client mix; plus advertised addresses that did not answer, likewise.",
      params: [],
      exampleResponse: `{
  "coverage": {
    "status": "floor",
    "notes": [
      "Counts only nodes that accept incoming connections; nodes behind a router cannot be crawled, so the real network is larger."
    ]
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/network/map"
  },
  "data": {
    "countries": [
      {
        "country": "United States",
        "nodes": 55
      },
      {
        "country": "Germany",
        "nodes": 24
      },
      {
        "country": "France",
        "nodes": 12
      }
    ],
    "unplaced": 0,
    "cellDegrees": 1,
    "cells": [
      {
        "lat": 48.5,
        "lon": 2.5,
        "nodes": 7,
        "country": "France",
        "city": "Aubervilliers",
        "clients": [
          {
            "client": "Zebra",
            "nodes": 5
          },
          {
            "client": "Zakura",
            "nodes": 2
          }
        ]
      }
    ],
    "notAnswering": {
      "total": 4952,
      "cells": [
        {
          "lat": 32.5,
          "lon": -96.5,
          "addresses": 397
        }
      ]
    }
  },
  "notes": [
    "A location is GeoIP's claim about an address, never a measurement; a node GeoIP could not place is counted in unplaced and drawn nowhere.",
    "notAnswering counts advertised addresses that did not complete a handshake within the answering window."
  ],
  "asOf": 1791117392
}`,
      notes: [
        "A location is GeoIP's claim about an address, never a measurement. Nodes GeoIP could not place are counted in `unplaced` and drawn nowhere.",
      ],
      toolNotes: ["A location is GeoIP's claim, never a measurement."],
    },
    {
      id: "nodes-concentration",
      method: "GET",
      path: "/v1/nodes/concentration",
      title: "How concentrated the hosting is",
      description:
        "The network operators hosting the most answering nodes, the top three's share, and /24 subnets with more than one node.",
      params: [],
      exampleResponse: `{
  "coverage": {
    "status": "floor",
    "notes": [
      "Counts only nodes that accept incoming connections; nodes behind a router cannot be crawled, so the real network is larger."
    ]
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/network/health"
  },
  "data": {
    "topNetworkOperators": [
      {
        "asn": 396982,
        "networkOperator": "Google LLC",
        "share": {
          "pct": 14.01,
          "numerator": 22,
          "denominator": 157
        }
      },
      {
        "asn": 16276,
        "networkOperator": "OVH SAS",
        "share": {
          "pct": 10.83,
          "numerator": 17,
          "denominator": 157
        }
      },
      {
        "asn": 14061,
        "networkOperator": "DigitalOcean, LLC",
        "share": {
          "pct": 7.64,
          "numerator": 12,
          "denominator": 157
        }
      }
    ],
    "topThreeOperators": {
      "pct": 32.48,
      "numerator": 51,
      "denominator": 157
    },
    "clusteredSubnets": [
      {
        "subnet": "154.21.212.x",
        "nodes": 4
      }
    ]
  },
  "notes": [
    "Grouped by autonomous system, never clustered into operators: two networks run by one company count separately, so real concentration can only be higher.",
    "A subnet is a /24, written a.b.c.x; the last octet is never published."
  ],
  "asOf": 1791117392
}`,
      notes: [
        "Grouped by autonomous system, never clustered into companies, so the real concentration can only be higher.",
        "A subnet is written a.b.c.x: the last octet is never published.",
      ],
      toolNotes: ["By autonomous system, never by company: a lower bound."],
    },
    {
      id: "nodes-history",
      method: "GET",
      path: "/v1/nodes/history",
      title: "Node software, hosting and countries, day by day",
      description:
        "Answering nodes per UTC day by release line, hosting network and country, last 90 recorded days.",
      params: [],
      exampleResponse: `{
  "coverage": {
    "status": "floor",
    "notes": [
      "Counts only nodes that accept incoming connections; nodes behind a router cannot be crawled, so the real network is larger."
    ]
  },
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/network/software"
  },
  "data": {
    "answeringWindowSeconds": 86400,
    "maxDays": 90,
    "software": {
      "recordingSince": "2026-06-29",
      "daysRecorded": 14,
      "days": [
        {
          "day": "2026-07-12",
          "answering": 40,
          "releases": [
            {
              "client": "Zebra",
              "release": "6.2",
              "nodes": 10
            },
            {
              "client": "Zebra",
              "release": "6.3",
              "nodes": 7
            },
            {
              "client": "Zakura",
              "release": "1.5",
              "nodes": 5
            },
            {
              "client": "Zakura",
              "release": "1.6",
              "nodes": 5
            }
          ]
        }
      ]
    },
    "hosting": {
      "recordingSince": "2026-06-29",
      "daysRecorded": 14,
      "minNodes": 3,
      "days": [
        {
          "day": "2026-07-12",
          "answering": 40,
          "networkOperators": [
            {
              "asn": 14061,
              "networkOperator": "DigitalOcean, LLC",
              "nodes": 14
            },
            {
              "asn": 24940,
              "networkOperator": "Hetzner Online GmbH",
              "nodes": 7
            },
            {
              "asn": 2516,
              "networkOperator": "KDDI CORPORATION",
              "nodes": 3
            }
          ],
          "other": {
            "nodes": 8,
            "networkOperators": 5
          },
          "unknownOperator": 8
        }
      ]
    },
    "countries": {
      "recordingSince": "2026-07-10",
      "daysRecorded": 3,
      "minNodes": 3,
      "days": [
        {
          "day": "2026-07-12",
          "answering": 40,
          "countries": [
            {
              "country": "United States",
              "nodes": 14
            },
            {
              "country": "Germany",
              "nodes": 7
            },
            {
              "country": "Finland",
              "nodes": 3
            }
          ],
          "other": {
            "nodes": 15,
            "countries": 9
          },
          "unplaced": 1
        }
      ]
    }
  },
  "notes": [
    "Each day is the network as it stood at that day's last crawl: nodes that answered in the 24 hours before it.",
    "release is the major.minor of the version a node declared; a user agent is the node's own claim and is not verified.",
    "A network operator hosting fewer than minNodes nodes that day is counted in other, never named. Grouped by autonomous system as GeoIP names it, never clustered into companies; unknownOperator counts nodes with no network found.",
    "A country holding fewer than minNodes nodes that day is counted in other, never named, by GeoIP's claim about each address; unplaced counts nodes GeoIP places in no country.",
    "At most maxDays trailing days; daysRecorded counts every recorded day."
  ],
  "asOf": 1783875480
}`,
      notes: [
        "The example response is abridged to the newest day and four release lines.",
        "Each day is the network at that day's last crawl: nodes that answered in the 24 hours before it. Every count is a lower bound.",
        "`release` is the major.minor of the version a node declared; a user agent is not verified.",
        "A network operator hosting fewer than `minNodes` nodes that day is counted in `other`, never named. Grouped by autonomous system as GeoIP names it, never by company.",
        "A country holding fewer than `minNodes` nodes that day is counted in `other`, by GeoIP's claim about each address. A country absent from a day held fewer, perhaps none; `/v1/nodes/geography` has its current count. `unplaced` counts nodes GeoIP places in no country.",
        "At most `maxDays` trailing days; `daysRecorded` counts every recorded day. Each record began on its own `recordingSince`: hosting after software, countries after both.",
      ],
      toolNotes: ["Those under minNodes that day are in other."],
    },
    {
      id: "wallet-servers",
      method: "GET",
      path: "/v1/wallet-servers",
      title: "What public light wallet servers send, as we check it",
      description:
        "Light wallet servers, compared hourly with our node. `complete`: every shielded transaction came in order, to us. No ranking.",
      params: [],
      exampleResponse: `{
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/wallet-servers"
  },
  "data": {
    "run": {
      "startedAt": 1798837425,
      "finishedAt": 1798837845,
      "fromHeight": 3734862,
      "toHeight": 3735010,
      "toHash": "00000000012bd2b3b4b7ab5ae7ac0c0d0b41d6a4f5b0f1cf0b2f1a0f5a4c7e19",
      "shieldedTransactions": 312
    },
    "stale": false,
    "discardedSince": 0,
    "servers": [
      {
        "host": "wallet-server.example",
        "state": "warning",
        "reason": null,
        "faultKinds": ["tx-missing"],
        "faults": [
          {
            "height": 3735008,
            "kind": "tx-missing",
            "txid": "abababababababababababababababababababababababababababababababab",
            "field": null,
            "expected": null,
            "received": null
          }
        ],
        "software": "lightwalletd",
        "version": "0.7.0",
        "tip": 3735020,
        "blocksBehind": 0,
        "firstAnswerMs": 184,
        "comparedFrom": 3734862,
        "comparedTo": 3735010,
        "last7d": { "checks": 168, "answered": 168, "complete": 166, "warnings": 2 },
        "last24h": ["complete", "warning", "…"]
      }
    ],
    "last24hChecks": [1798833825, 1798837425, "…"],
    "intervalSeconds": 3600,
    "staleAfterSeconds": 10800
  },
  "unknowns": { "data.servers.0.reason": "nonexistent" },
  "notes": ["…"],
  "asOf": 1798838925
}`,
      notes: [
        "`state`: `complete`; `warning` (two answers and a later check showed the same fault; one in a block is listed for a day, `no-tree-size` and `order` while the newest answer has them); `checking` (something did not match just now and is not confirmed, so no details); `behind` and `stuck` (more than 100 blocks), with no fault in the blocks compared, which are none when `comparedTo` is null; `no_answer`, whose `reason` is `unreachable`, `timeout`, `refused`, `oversize`, `unreadable` or `unsteady`.",
        "Compared: each block's hash, previous hash and time, every shielded transaction and what a wallet reads of it, their order, and the note counts (tree sizes). Not compared: fees and transparent parts.",
        "`faults` holds at most ten, with what our node says (`expected`) and what the server sent (`received`) where that is a value.",
        "A server is asked from the block after its last answer, at most 300 blocks: `comparedFrom` and `comparedTo` are its own. `run.fromHeight` is the lowest block anyone was asked for, and `run.toHeight` is ten below our tip.",
        "`last24h` is the server's state in each check of `last24hChecks`, oldest first; null where it was not asked. `last7d`: `complete` and `warnings` are parts of `answered`.",
        "A check whose fault may be on our side judges nobody: `discardedSince` counts those after this one. Once `stale`, the newest check ended more than `staleAfterSeconds` ago.",
        "It is not in the open dataset: it is our record of other people's servers, kept to say how they do now.",
      ],
      // The description carries the caveats a model needs; the notes are for a developer.
      toolNotes: [],
    },
    {
      id: "attestations",
      method: "GET",
      path: "/v1/network/attestations",
      title: "The zero-indexer hub's enclave, as we check it",
      description:
        "The zero-indexer hub's Nitro attestation, checked by us every 10 minutes. `code-matched`: code rebuilt by us; `enclave-verified`: code NOT checked. `connection`: ours only.",
      params: [],
      exampleResponse: `{
  "source": {
    "name": "ShieldedScan",
    "url": "https://shieldedscan.xyz/network/attestations"
  },
  "data": {
    "endpoint": "https://hub.zcash.caution.co",
    "status": "code-matched",
    "stale": false,
    "checkedAt": 1797014446,
    "evidence": { "status": "verified", "reason": "valid" },
    "connection": { "status": "bound", "reason": "certificate-matches" },
    "release": { "status": "matched", "reason": "measurement-reproduced" },
    "rebuiltRelease": {
      "version": "v0.3.0",
      "sourceUrl": "https://github.com/ShieldedLabs/zero-indexer",
      "sourceCommit": "15206e145c70f9e8ac7a57cd6a470ef6a037779e",
      "deployedCommit": "9cb53003519c6f3f77a5bbef35bc1a4a2ed441bb",
      "difference": "The operator's settings file has one extra network rule, for the indexer it used before. It changes nothing in the measured image: the host applies network rules, outside the measurement.",
      "rebuiltOn": "2026-12-17",
      "evidenceUrl": "https://github.com/BitFalco21/shieldedscan/tree/main/docs/hub-rebuilds/v0.3.0"
    },
    "measurement": {
      "pcr0": "217c9abe6ed3961f63f7623836449063a6ffbc138152228180d973e962ea9e203069c7e4be527638813fbecddb549582",
      "pcr1": "217c9abe6ed3961f63f7623836449063a6ffbc138152228180d973e962ea9e203069c7e4be527638813fbecddb549582",
      "pcr2": "21b9efbc184807662e966d34f390821309eeac6802309798826296bf3e8bec7c10edb30948c90ba67310f7b964fc500a",
      "pcr1EqualsPcr0": true,
      "unchangedSince": 1797010846,
      "changes": 0,
      "recordingSince": 1797010846
    },
    "lastVerifiedAt": 1797014446,
    "documentTimestamp": 1797014447,
    "documentSha256": "58a370f9aa91d429e00b9c99dde47286baaa86d5c4ee3a481063ae49820eac74",
    "tlsCertSha256": "f9694c3936b656c3fc01daf33b7c421303cda560ab8402b49c06def0efa77285",
    "claimedCommit": "717f6848f5a4403f6fb7255580b9368e80a77fdc",
    "documentUrl": "/v1/network/attestations/document",
    "rootSha256": "641a0321a3e244efe456463195d606317ed7cdcc3c1756e09893f3c68f79bb5b",
    "last24h": { "checks": 7, "verified": 7 },
    "intervalSeconds": 600,
    "staleAfterSeconds": 1800
  },
  "unknowns": {},
  "notes": ["…"],
  "asOf": 1797014470
}`,
      notes: [
        "`status` sums up the three verdicts: `code-matched` (all three hold), `enclave-verified` (a real Nitro enclave, its code not checked), `enclave-unbound` (a real enclave, but the document named no certificate to compare with ours), `connection-mismatch`, `failed`, `unreachable`, `stale` (the newest check is older than `staleAfterSeconds`), `never-checked` or `off`.",
        "`evidence.reason` names the first check that failed: `malformed-response`, `malformed-document`, `unsupported-algorithm`, `untrusted-root`, `broken-chain`, `certificate-not-valid`, `bad-signature`, `nonce-mismatch`, `stale-document` or `debug-enclave`; `timeout`, `connection-error` and `http-error` are `unreachable`.",
        "`connection` proves only that the certificate we were served is the one the enclave names. The operator controls DNS, so another reader's connection may reach another server.",
        "`release` is `matched` only when we rebuilt the enclave image ourselves and got this exact PCR0, PCR1 and PCR2, with a program byte for byte our own build of `rebuiltRelease` from its public source. It shows which code runs, not that the code has no bugs; `difference` says, in our words, what the operator's published files add to the public repository, and `evidenceUrl` is the public record of the rebuild. Any other measurement is `not-checked` and `rebuiltRelease` is null, as after an update until we rebuild it. `claimedCommit` is what the endpoint's unsigned manifest says; no verdict rests on it.",
        "`measurement` holds PCR0, PCR1 and PCR2 of the newest verified check; `pcr1EqualsPcr0` says whether that document shows them equal. `changes` counts verified checks whose PCR0, PCR1 or PCR2 differed from the one before, since `recordingSince`.",
        "Once `stale`, `evidence`, `connection`, `release` and `rebuiltRelease` are null with the reason `stale`: they spoke for a check too old to count.",
        "This explorer's own lookups of a missing transaction do not check the attestation on each connection; this record is a separate check every ten minutes.",
      ],
      // The description carries the caveats a model needs; the notes are for a developer.
      toolNotes: [],
    },
    {
      id: "attestation-document",
      method: "GET",
      path: "/v1/network/attestations/document",
      title: "The newest attestation document, to verify yourself",
      description:
        "The newest raw attestation document the hub returned to our check, base64 as received, with the nonce we sent, the TLS certificate we were served and the AWS root it must chain to. Served as a file.",
      params: [],
      exampleResponse: `{
  "endpoint": "https://hub.zcash.caution.co",
  "checkedAt": 1797014446,
  "evidence": { "status": "verified", "reason": "valid" },
  "newestCheck": true,
  "nonce": "…",
  "tlsCertSha256": "f9694c3936b656c3fc01daf33b7c421303cda560ab8402b49c06def0efa77285",
  "rootSha256": "641a0321a3e244efe456463195d606317ed7cdcc3c1756e09893f3c68f79bb5b",
  "document": "hEShATgioFkRsb9pbW9kdWxlX2lk…",
  "notes": ["…"]
}`,
      notes: [
        "A 404 when no document is held yet. `evidence` is what our check found for this document; `newestCheck` false means a newer check returned none. A failed or older document is served to be examined, never as the enclave's current state.",
        "`nonce` is the base64 string we sent; the document's `nonce` field carries its decoded bytes.",
      ],
    },
  ],
};
