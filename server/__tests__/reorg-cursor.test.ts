import type { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { encodeCursor } from "@/data/cursor";
import { listReorgEvents } from "../reorg-routes";

it("reads a cursor with a fractional id as no cursor, never binding it to a BIGINT", async () => {
  const query = vi.fn().mockResolvedValue({ rows: [] });
  await listReorgEvents({ query } as unknown as Pool, {
    limit: 5,
    before: encodeCursor(1_700_000_000, "1.5"),
  });
  expect(query.mock.calls.flatMap((call) => (call[1] as unknown[]) ?? [])).not.toContain(1.5);
});
