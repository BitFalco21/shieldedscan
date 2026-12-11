import { describe, expect, it } from "vitest";
import { entityBlock } from "../tools/entities";
import { HUB_QUEUE_NOTE } from "../tools/notes";

/**
 * A transaction lookup that finds nothing reaches the model with what a zero-indexer hub said, and
 * a note on how to say it: queued means "around block N", an estimate; anything else means this
 * explorer has no record, never that the transaction does not exist; and never who sent it.
 */

const TXID = "ab".repeat(32);
const PATH = `/v1/transactions/${TXID}`;
const USD = { priceUsd: null, rate: 1, currency: "usd" };

const notFound = (hubQueue: unknown) =>
  JSON.stringify({
    error: { code: "not_found", message: "no such transaction" },
    requestId: "r",
    asOf: 1,
    hubQueue,
  });

describe("the hub's answer on a transaction 404", () => {
  it("carries the note and the payload when the hub was asked", () => {
    const block = entityBlock(
      PATH,
      "2026-12-11T00:00:00Z",
      notFound({
        txid: TXID,
        state: "queued",
        nextFlushHeight: 3_700_020,
        blocksToFlush: 5,
        tipHeight: 3_700_015,
        checkedAt: 1,
      }),
      USD,
    );
    expect(block).toContain(HUB_QUEUE_NOTE);
    expect(block).toContain('"state": "queued"');
    expect(block).toContain("3700020");
  });

  it("says nothing about a hub for an id that was not a txid", () => {
    expect(entityBlock(PATH, "t", notFound(null), USD)).not.toContain(HUB_QUEUE_NOTE);
  });

  it("is not attached to the privacy drill-down or to a transaction that was found", () => {
    expect(entityBlock(`${PATH}/privacy`, "t", notFound({ state: "queued" }), USD)).not.toContain(
      HUB_QUEUE_NOTE,
    );
    expect(entityBlock(PATH, "t", JSON.stringify({ txid: TXID }), USD)).not.toContain(
      HUB_QUEUE_NOTE,
    );
  });

  it("states the rules the answer needs, and nothing about the sender", () => {
    expect(HUB_QUEUE_NOTE).toMatch(/ESTIMATE/);
    expect(HUB_QUEUE_NOTE).toMatch(/never claim it does not exist/);
    expect(HUB_QUEUE_NOTE).toMatch(/Never say who sent it/);
  });
});
