import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentConsole } from "../../AgentConsole";
import { newExchange } from "../../exchange";
import type { StartPreviews } from "../../start-previews";
import { clearHandoff, handOff, peekHandoff } from "../handoff";

/**
 * The bubble's ↗: the turns cross into the console in memory, once, and nothing is left behind
 * for a later visit to the console to pick up.
 */
const NO_PREVIEWS: StartPreviews = {
  exchanges: null,
  "pool-balances": null,
  "shielded-now": null,
  largest: null,
  "mining-pools": null,
  "halving-prices": null,
};

afterEach(() => clearHandoff());

describe("bubble handoff", () => {
  it("an empty conversation leaves nothing to carry", () => {
    handOff([]);
    expect(peekHandoff()).toBeNull();
  });

  it("the console opens on the carried turns and lets go of them", () => {
    const turn = {
      ...newExchange(4, "what happened in block 2481032?", 0),
      answer: "Two transactions.",
      status: "complete" as const,
    };
    handOff([turn]);
    render(<AgentConsole previews={NO_PREVIEWS} />);
    expect(screen.getByRole("heading", { name: /what happened in block 2481032\?/ })).toBeTruthy();
    expect(screen.getByText("Two transactions.")).toBeTruthy();
    expect(peekHandoff()).toBeNull();
  });
});
