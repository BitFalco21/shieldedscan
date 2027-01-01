import tls from "node:tls";
import { expect, it, vi } from "vitest";

import { INFO_TIMEOUT_MS } from "../check-server";
import { CONNECT_ATTEMPT_MS, callServer } from "../grpc-stream";

it("gives a far server time to connect, and a dead address not all of it", async () => {
  const socket = vi.spyOn(tls, "connect");
  // Refused by our own lookup, which takes no private address: what matters is what reaches the socket.
  await callServer({ host: "localhost", port: 1 }, "Any", Buffer.alloc(0), {
    timeoutMs: 1_000,
    maxBytes: 1,
  }).catch(() => undefined);
  const options = socket.mock.calls.flat().find((arg) => typeof arg === "object");
  expect(options).toMatchObject({ autoSelectFamilyAttemptTimeout: CONNECT_ATTEMPT_MS });
  expect(CONNECT_ATTEMPT_MS).toBeGreaterThan(1_000);
  expect(2 * CONNECT_ATTEMPT_MS).toBeLessThan(INFO_TIMEOUT_MS);
});
