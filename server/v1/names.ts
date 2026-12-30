import { Hono, type Context } from "hono";
import { parseZnsName, ZNS_CAVEAT } from "@/domain";
import {
  type PublishedName,
  resolveZnsName,
  withheldReason,
  type ZnsNameSource,
  type ZnsNameTable,
  type ZnsResolution,
} from "../zns-names";
import type { V1Name, V1NameBinding } from "./dto";
import { errorBody, routeGroupErrors, setCache } from "./http";
import { withUnknowns } from "./map";
import { ParamError, rejectUnknown } from "./params";

/**
 * `/v1/names/{name}`: where a Zcash name points. The answer may be paid to, so it is refused rather
 * than guessed: an address is stated only for a registration in force that passed every check
 * (`zns.ts`), and whatever keeps us from looking is a 503, never "unregistered".
 *
 * Answered from this process's own table, so nobody else learns which name was asked. No list, no
 * search and no lookup by address: nothing in a registration proves control of the address it names,
 * so a name found by address could be a stranger's label on it.
 */

export const V1_NAMES_PATH = "/v1/names/{name}";

/** The registry is read every two minutes; a copy that aged out needs one good read. */
const RETRY_AFTER_SECONDS = 60;

const NAME_RULE =
  "a Zcash name is 1 to 63 letters a-z or digits 0-9, in any case, optionally ending in .zec or .zcash";

const REFUSALS = {
  none: "we hold no copy of the Zcash name registry right now",
  age: "our copy of the Zcash name registry is too old to answer from",
  lag: "the Zcash name registry is too far behind the chain to answer from",
  unreadable: "the Zcash name registry lists an entry we cannot read, which could be this name",
} as const;

function refuse(c: Context, why: keyof typeof REFUSALS): Response {
  c.header("Retry-After", String(RETRY_AFTER_SECONDS));
  const message = `${REFUSALS[why]}; this says nothing about whether the name is registered. Retry later`;
  return c.json(errorBody(c, "upstream_unavailable", message), 503);
}

function toBinding({ registration: r }: PublishedName, tipHeight: number): V1NameBinding {
  return {
    action: r.lastAction === "CLAIM" ? "claim" : "update",
    txid: r.txid,
    height: r.height,
    timestamp: r.timestamp,
    confirmations: tipHeight - r.height + 1,
  };
}

function toName(name: string, resolution: ZnsResolution, table: ZnsNameTable): V1Name {
  const entry = "entry" in resolution ? resolution.entry : null;
  return withUnknowns(
    {
      name,
      status: resolution.status,
      address: resolution.status === "registered" ? resolution.entry.registration.address : null,
      expiresAt: entry?.expiresAt ?? null,
      binding: entry && toBinding(entry, table.tipHeight),
      indexerHeight: table.indexerHeight,
      tipHeight: table.tipHeight,
      caveat: ZNS_CAVEAT,
      asOf: table.asOf,
    },
    entry?.expiresAt === null ? { expiresAt: "nonexistent" } : {},
  );
}

export function v1NameRoutes(
  source: ZnsNameSource | undefined,
  now: () => number = Date.now,
): Hono {
  const app = new Hono();
  app.onError(routeGroupErrors(REFUSALS.none, RETRY_AFTER_SECONDS));
  app.get("/v1/names/:name", (c) => {
    // First, so that it stands on every answer, the refusals included: a copy kept by anything
    // between us and the payer could name an address the name has moved away from.
    setCache(c, "never");
    rejectUnknown(c.req.query(), []);
    const name = parseZnsName(c.req.param("name"));
    if (name === null) throw new ParamError("invalid_parameter", NAME_RULE);
    const table = source?.current() ?? null;
    if (table === null) return refuse(c, "none");
    const nowSeconds = Math.floor(now() / 1000);
    const withheld = withheldReason(table, nowSeconds);
    if (withheld !== null) return refuse(c, withheld);
    const resolution = resolveZnsName(table, name, nowSeconds);
    return resolution === null ? refuse(c, "unreadable") : c.json(toName(name, resolution, table));
  });
  return app;
}
