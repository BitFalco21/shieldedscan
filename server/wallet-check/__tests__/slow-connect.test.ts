import tls from "node:tls";
import { expect, it, vi } from "vitest";

import { CONNECT_ATTEMPT_MS, callServer } from "../grpc-stream";

it("gives a far server time to connect, and a dead address not all of it", async () => {
  const socket = vi.spyOn(tls, "connect");
  // The test machine itself, where nothing listens: what matters is what reaches the socket.
  await callServer({ host: "localhost", port: 1 }, "Any", Buffer.alloc(0), {
    timeoutMs: 1_000,
    maxBytes: 1,
  }).catch(() => undefined);
  const options = socket.mock.calls.flat().find((arg) => typeof arg === "object");
  expect(options).toMatchObject({ autoSelectFamilyAttemptTimeout: CONNECT_ATTEMPT_MS });
  // Half a second is a slow way around the world; the shortest call is given ten.
  expect(CONNECT_ATTEMPT_MS).toBeGreaterThan(1_000);
  expect(CONNECT_ATTEMPT_MS).toBeLessThan(5_000);
});
