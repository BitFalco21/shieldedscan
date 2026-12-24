import { expect, it } from "vitest";
import { readsAsDeliberation, splitLeadingWorking } from "../agent/guard";

it("reads a long run of blank lines as one, wherever it falls", () => {
  const run = "\n".repeat(16_000);
  expect(readsAsDeliberation(`The balance is 5 ZEC.${run}It was read today.`)).toBe(false);
  expect(readsAsDeliberation(`Let me${run}check the pool.`)).toBe(true);
  const split = splitLeadingWorking(
    `Let me check the pool.${run}The Orchard pool holds 5 ZEC at this block.`,
  );
  expect(split?.answer).toBe("The Orchard pool holds 5 ZEC at this block.");
});
