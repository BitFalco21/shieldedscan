import { describe, expect, it } from "vitest";
import { estimateStop, upgradeCountdown, utcDayFromSeconds } from "@/domain";
import { getBlockMarks, getNodeSoftwareProfile } from "@/fixtures/node-software";
import { BLOCK_MARKS_PATH } from "../../block-marks";
import { AgentTools, sourceLinkFor } from "../tools";
import { NODE_SOFTWARE_PATHS, nodeSoftwarePath } from "../tools/specs";
import { enrichFees24h } from "../tools/page-figures";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/** Zeno and the per-software pages: `chain_status` 'node-software', one facet over seven reads. */
const run = (overrides: Partial<Record<string, unknown>> = {}, include = ["node-software"]) =>
  new AgentTools(makeV1(), makeChain(overrides), () => FIXTURE_NOW_MS).dispatch(
    "chain_status",
    JSON.stringify({ include }),
  );

describe("chain_status 'node-software'", () => {
  it("reads every per-software figure, with one note above them", async () => {
    const { content, endpoints } = await run();
    expect(endpoints).toEqual(NODE_SOFTWARE_PATHS.map((p) => `GET ${p}`));
    expect(content.match(/WHAT EACH NODE IMPLEMENTATION RUNS AND BUILDS/g)).toHaveLength(1);
    // The reading rules the pages print: the mark is the coinbase's word, a pool is named by its
    // reviewed payout address, counts are lower bounds, dates are estimates.
    expect(content).toMatch(/COINBASE'S WORD/);
    expect(content).toMatch(/named only by its reviewed payout address/);
    expect(content).toMatch(/LOWER BOUND/);
    expect(content).toMatch(/ESTIMATE at the last week's measured/);
  });

  it("states each block split with its denominator, and names only reviewed pools", async () => {
    const { content } = await run();
    const marks = getBlockMarks();
    expect(content).toContain(`of ${marks.totals.blocks.toLocaleString("en-US")} blocks`);
    expect(content).toMatch(/"ViaBTC: Zakura 4,278 \(60%\) · Zebra 2,887 \(40%\)/);
    expect(content).toMatch(/"shielded coinbase \(no payout address to review\): /);
    expect(content).toMatch(/"unattributed \(no reviewed payout address\): /);
  });

  it("counts Zakura's stops from the block read's tip, as the page does", async () => {
    const { content } = await run();
    const marks = getBlockMarks();
    const c = upgradeCountdown(getNodeSoftwareProfile("Zakura").releases, marks.tipHeight);
    const day = (h: number) =>
      utcDayFromSeconds(estimateStop(h, marks.tipHeight, marks.spacingSeconds, marks.asOf).at!);
    expect(c.sooner.nodes).toBeGreaterThan(0);
    expect(content).toContain(`"nodes": ${c.sooner.nodes}`);
    expect(content).toContain(`"estimatedStopDay": "${day(c.sooner.byHeight!)}"`);
    expect(content).toContain(`"nodes": ${c.stopped.nodes}`);
  });

  it("says the countdown has no tip when the block read fails, and keeps the rest", async () => {
    const { content, endpoints } = await run({ [BLOCK_MARKS_PATH]: null });
    expect(content).toMatch(new RegExp(`<unavailable source="GET ${BLOCK_MARKS_PATH}"`));
    expect(content).toContain('"upgradeCountdown": null');
    expect(content).toMatch(/no stop can be placed against the tip/);
    expect(endpoints).not.toContain(`GET ${BLOCK_MARKS_PATH}`);
    expect(endpoints).toContain(`GET ${nodeSoftwarePath("Zakura")}`);
  });

  it("refuses a profile that answers for another client", async () => {
    const { content } = await run({
      [nodeSoftwarePath("Zakura")]: getNodeSoftwareProfile("Zebra"),
    });
    expect(content).toMatch(/answered for Zebra, not Zakura/);
  });

  it("cites the page each read's figures are printed on", () => {
    expect(sourceLinkFor(`GET ${nodeSoftwarePath("Zebra")}`)).toEqual({
      label: "Zebra nodes",
      href: "/network/software/zebra",
    });
    expect(sourceLinkFor("GET /chain/network/releases")?.href).toBe("/network/upgrade");
    expect(sourceLinkFor(`GET ${BLOCK_MARKS_PATH}`)?.href).toBe("/network/software/zakura");
    expect(sourceLinkFor("GET /chain/network/peers")?.href).toBe("/network");
  });
});

describe("the figures riding along on 'reorgs' and 'fees'", () => {
  it("hands the orphan rate over as text with both counts", async () => {
    const { content } = await run({}, ["reorgs"]);
    expect(content).toMatch(/THE OBSERVED ORPHAN RATE/);
    expect(content).toMatch(/"rateText": "[<\d.]+% \(\d+ orphaned of [\d,]+ canonical blocks\)"/);
    expect(content).toMatch(/"week of \d{4}-\d{2}-\d{2}: \d+ reorgs?/);
    expect(sourceLinkFor("GET /chain/reorgs/orphan-rate")?.href).toBe("/reorgs");
  });

  it("says a partly covered fee total is a floor, and an unmeasured one is no figure", () => {
    expect(enrichFees24h({ zat: 1_000_000, blocksCovered: 9, blocksTotal: 10 })).toMatchObject({
      complete: false,
      feesText: "at least 0.01 ZEC, from 9 of 10 blocks",
    });
    expect(enrichFees24h({ zat: 0, blocksCovered: 0, blocksTotal: 10 })).toMatchObject({
      feesZat: null,
      feesText: null,
    });
  });
});
