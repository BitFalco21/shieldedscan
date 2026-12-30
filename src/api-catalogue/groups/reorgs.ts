import type { ApiGroup } from "../types";

export const REORGS_GROUP: ApiGroup = {
  id: "reorgs",
  label: "Reorgs",
  endpoints: [
    {
      id: "reorgs-list",
      method: "GET",
      path: "/v1/reorgs",
      title: "Observed reorganisations",
      description:
        "Chain reorganisations this explorer's node detected and rolled back, with both hashes captured at the rollback: the orphaned hash survives nowhere else. Observed only; there is no way to report one.",
      params: [
        {
          name: "limit",
          kind: "query",
          type: "integer ≤ 100",
          required: false,
          description: "Page size. Default 25.",
        },
        {
          name: "cursor",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Next page: hand back the nextCursor you were given.",
        },
        {
          name: "before",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Page older.",
        },
        {
          name: "after",
          kind: "query",
          type: "cursor",
          required: false,
          description: "Page newer.",
        },
      ],
      exampleResponse: `{
  "items": [
    {
      "detectedAt": 1753740012,
      "height": 3429102,
      "depth": 1,
      "orphanedHash": "0000000001a7c9…",
      "replacedBy": "00000000009f21…"
    }
  ],
  "nextCursor": null,
  "prevCursor": null
}`,
      notes: ["`orphanedHash` is no longer in the chain — do not build a block link from it."],
    },
    {
      id: "reorgs-summary",
      method: "GET",
      path: "/v1/reorgs/summary",
      title: "Reorg observation summary",
      description:
        "Reorg counts, with the scope that bounds them: one node polling every 5 seconds misses orphans that live and die between polls. Also the share of blocks orphaned (`orphanRate`: 24 hours, 7 and 30 days, before and since the newest network upgrade, per day) and the reorgs of each week.",
      params: [],
      exampleResponse: `{
  "scope": {
    "basis": "observed",
    "observer": "single-node",
    "networkCensus": false,
    "observingSince": 1785242077,
    "pollIntervalSeconds": 5,
    "detectionLimit": "a block orphaned and replaced between two polls is never observed; depth-1 reorgs are routine on proof of work"
  },
  "observedCount": 510,
  "deepestDepth": 2,
  "orphanRate": {
    "asOf": 1798629305,
    "upgrade": {
      "name": "NU7",
      "height": 3543405,
      "activatedAt": 1793932442
    },
    "windows": [
      {
        "window": "24h",
        "ratePct": 0.087,
        "orphans": 3,
        "blocks": 3448,
        "firstBlockAt": 1798542912,
        "lastBlockAt": 1798629272,
        "partial": false
      },
      {
        "window": "7d",
        "ratePct": 0.1033,
        "orphans": 25,
        "blocks": 24193,
        "firstBlockAt": 1798024524,
        "lastBlockAt": 1798629272,
        "partial": false
      },
      {
        "window": "30d",
        "ratePct": 0.0897,
        "orphans": 93,
        "blocks": 103650,
        "firstBlockAt": 1796037341,
        "lastBlockAt": 1798629272,
        "partial": false
      },
      {
        "window": "before-upgrade",
        "ratePct": 0.2289,
        "orphans": 264,
        "blocks": 115325,
        "firstBlockAt": 1785242085,
        "lastBlockAt": 1793932401,
        "partial": true
      },
      {
        "window": "since-upgrade",
        "ratePct": 0.1322,
        "orphans": 248,
        "blocks": 187645,
        "firstBlockAt": 1793932442,
        "lastBlockAt": 1798629272,
        "partial": false
      }
    ],
    "days": [
      {
        "day": "2026-12-29",
        "ratePct": 0.058,
        "orphans": 2,
        "blocks": 3449,
        "partial": false
      },
      {
        "day": "2026-12-30",
        "ratePct": 0.1224,
        "orphans": 2,
        "blocks": 1634,
        "partial": true
      }
    ]
  },
  "weeks": [
    {
      "weekStart": "2026-12-21",
      "reorgs": 26,
      "deepest": 1,
      "partial": false
    },
    {
      "weekStart": "2026-12-28",
      "reorgs": 6,
      "deepest": 1,
      "partial": true
    }
  ],
  "weeksAsOf": 1798629305,
  "asOf": 1798629485
}`,
      notes: [
        "`orphanRate` is orphaned blocks as a percentage of the blocks in the main chain over the same span, with both counts beside it. One node misses some orphans, so every rate and count is a lower bound.",
        "`before-upgrade` and `since-upgrade` split at `upgrade.height`, because the time between blocks changed there. `before-upgrade` starts when this node began observing (`scope.observingSince`), not at the start of the chain.",
        "`days` carries the last 60 UTC days, or fewer since observation began. `ratePct` is null where no block is held for the span.",
        "`weeks` start on Monday (UTC), and a week with no reorg is listed with `reorgs` 0 and `deepest` null.",
        "`partial` marks a window, day or week observed for only part of its length: the running one, or the one observation began in.",
        "`orphanRate.asOf` and `weeksAsOf` say when each was read. Either part is null, with its reason in `unknowns`, when it could not be read; the counts above still answer.",
      ],
      toolNotes: ["Every rate and count is a lower bound. `partial`: a span watched only in part."],
    },
  ],
};
