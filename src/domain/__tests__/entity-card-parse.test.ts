import { describe, expect, it } from "vitest";
import * as cards from "@/features/agent/testing/cards";
import { parseEntityCard, type EntityCard } from "..";

/** The strict parser: every card we draw comes through unchanged, and one wrong field drops it. */

const { SHIELDING_CARD, CROWDED_CARD, BLOCK_CARD, ADDRESS_CARD } = cards;
const wire = (c: unknown) => JSON.parse(JSON.stringify(c)) as unknown;

describe("parseEntityCard", () => {
  it.each(Object.entries(cards))("takes %s whole", (_, card) => {
    expect(parseEntityCard(wire(card))).toEqual(card);
  });

  it.each<[string, EntityCard, object]>([
    ["another version", BLOCK_CARD, { v: 2 }],
    ["an unknown kind", BLOCK_CARD, { kind: "pool" }],
    ["a txid that is not one", SHIELDING_CARD, { txid: "../x" }],
    ["a label of its own", SHIELDING_CARD, { label: "STOLEN" }],
    ["a pending one dated 1970", SHIELDING_CARD, { block: { height: 1, timestamp: 0 } }],
    ["more out than in", SHIELDING_CARD, { restZat: -1 }],
    ["a negative fee", SHIELDING_CARD, { feeZat: -1 }],
    ["an amount in words", SHIELDING_CARD, { feeZat: "11000" }],
    [
      "a pool twice on a side",
      SHIELDING_CARD,
      { pools: { ...CROWDED_CARD.pools, to: [1, 2].map((zat) => ({ pool: "orchard", zat })) } },
    ],
    [
      "a pool with a negative amount",
      SHIELDING_CARD,
      { pools: { from: [], also: [], to: [{ pool: "orchard", zat: -5 }] } },
    ],
    [
      "named addresses that do not make the total",
      SHIELDING_CARD,
      {
        inputs: {
          ...SHIELDING_CARD.inputs,
          whole: { ...SHIELDING_CARD.inputs.whole, totalZat: 5 },
        },
      },
    ],
    [
      "addresses counted and not named",
      SHIELDING_CARD,
      {
        inputs: { ...SHIELDING_CARD.inputs, whole: { ...SHIELDING_CARD.inputs.whole, named: [] } },
      },
    ],
    ["kinds that do not make the count", BLOCK_CARD, { txCount: 9 }],
    [
      "a payee on a shielded miner",
      BLOCK_CARD,
      { miner: { ...BLOCK_CARD.miner, kind: "shielded" } },
    ],
    ["an address that is a path", ADDRESS_CARD, { address: "t1/../../ai-agent?ask=something" }],
    ["a rank with no block", ADDRESS_CARD, { rankHeight: null }],
    ["a missing rank with no reason", ADDRESS_CARD, { rank: null }],
  ])("drops %s", (_, card, over) => {
    expect(parseEntityCard(wire({ ...card, ...over }))).toBeNull();
  });

  it("drops what is no object, and a card with a field missing", () => {
    for (const raw of [null, undefined, [], "x", 1]) expect(parseEntityCard(raw)).toBeNull();
    for (const card of [SHIELDING_CARD, BLOCK_CARD, ADDRESS_CARD])
      for (const key of Object.keys(card))
        expect(parseEntityCard({ ...card, [key]: undefined }), key).toBeNull();
  });
});
