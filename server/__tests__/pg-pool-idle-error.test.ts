import { afterEach, describe, expect, it, vi } from "vitest";
import { createPool } from "../pg-pool";

afterEach(() => vi.restoreAllMocks());

describe("createPool", () => {
  it("outlives an idle connection that Postgres closed", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pool = createPool("postgres://nobody@127.0.0.1:1/none");
    // An emitter throws when "error" has no listener, which is what ended the process.
    expect(() =>
      pool.emit("error", new Error("terminating connection"), {} as never),
    ).not.toThrow();
    expect(log).toHaveBeenCalledOnce();
    await pool.end();
  });
});
