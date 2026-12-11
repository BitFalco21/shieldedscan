import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { TransportTimeout, fetchAttestation, requestTransport } from "../fetch";
import type { CheckRecord } from "../store";
import { AttestationTracker } from "../tracker";

/** The transport against a local HTTP server: the deadline is wall-clock, not per byte. */
const transport = requestTransport(request as never);

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

function listen(handler: Parameters<typeof createServer>[1]): Promise<URL> {
  server = createServer(handler);
  return new Promise((resolve) =>
    server!.listen(0, "127.0.0.1", () =>
      resolve(new URL(`http://127.0.0.1:${(server!.address() as AddressInfo).port}/attestation`)),
    ),
  );
}

describe("requestTransport", () => {
  it("fails a server that drips its answer within the deadline, however steadily it sends", async () => {
    const url = await listen((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      // A byte every 50 ms: an idle timeout would never fire.
      const drip = setInterval(() => res.write(" "), 50);
      res.on("close", () => clearInterval(drip));
    });
    const started = Date.now();
    await expect(transport(url, "{}", 400)).rejects.toBeInstanceOf(TransportTimeout);
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(await fetchAttestation(url, "bm9uY2U=", transport, 400)).toMatchObject({
      ok: false,
      reason: "timeout",
    });
    // And the tracker stores that as a result, not a gap.
    const records: CheckRecord[] = [];
    const tracker = new AttestationTracker({
      endpoint: url.origin,
      store: {
        record: async (r) => {
          records.push(r);
        },
        report: () => Promise.reject(new Error("unused")),
        latestDocument: () => Promise.reject(new Error("unused")),
      },
      log: () => undefined,
      transport,
      timeoutMs: 400,
    });
    await tracker.checkOnce();
    expect(records).toMatchObject([{ evidence: "timeout", document: null, pcrs: null }]);
  });

  it("reads a whole answer and posts the nonce", async () => {
    let received = "";
    const url = await listen((req, res) => {
      req.on("data", (c: Buffer) => (received += c.toString()));
      req.on("end", () => res.end(JSON.stringify({ document: "AAAA" })));
    });
    const answer = await transport(url, '{"nonce":"bm9uY2U="}', 2_000);
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body.toString())).toEqual({ document: "AAAA" });
    expect(received).toBe('{"nonce":"bm9uY2U="}');
  });
});
