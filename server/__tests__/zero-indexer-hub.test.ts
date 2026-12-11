import { describe, expect, it, vi } from "vitest";
import {
  HUB_ANSWER_TTL_MS,
  ZeroIndexerHub,
  classifyHubReply,
  hubWireHash,
} from "../zero-indexer-hub";

/**
 * The client to a zero-indexer hub's `POST /transaction`, held to the protocol in
 * github.com/ShieldedLabs/zero-indexer (`hub/src/server.rs`; parsing as `shim/src/hub.rs` does).
 */

const TXID = "0102030405060708091011121314151617181920212223242526272829303132";

const octet = (body: BodyInit | null, height: string | null, status = 200) => {
  const headers = new Headers({ "content-type": "application/octet-stream" });
  if (height !== null) headers.set("x-tx-height", height);
  return new Response(body, { status, headers });
};
const text = (status: number, body: string) =>
  new Response(body, { status, headers: { "content-type": "text/plain" } });

const QUEUED = () => octet(null, "0");
const UNKNOWN = () => text(404, "transaction not found");

describe("the wire hash", () => {
  it("is the displayed txid's bytes reversed (internal order)", () => {
    const bytes = hubWireHash(TXID);
    expect(bytes).toHaveLength(32);
    expect(bytes[0]).toBe(0x32);
    expect(bytes[31]).toBe(0x01);
    expect(Buffer.from(bytes).toString("hex")).toBe(
      Buffer.from(TXID, "hex").reverse().toString("hex"),
    );
  });

  it("refuses anything but 64 hex characters", () => {
    for (const bad of ["", "zz".repeat(32), TXID.slice(1), `${TXID}00`]) {
      expect(() => hubWireHash(bad)).toThrow(TypeError);
    }
  });
});

describe("reading a reply", () => {
  it("is queued only on 200, octet-stream, height 0 and an empty body", async () => {
    expect(await classifyHubReply(QUEUED())).toBe("queued");
  });

  it("is published when the hub's indexer returned the transaction", async () => {
    expect(await classifyHubReply(octet(new Uint8Array([5, 0, 0, 128]), "0"))).toBe("published");
    expect(await classifyHubReply(octet(new Uint8Array(10_000), "3600000"))).toBe("published");
  });

  it("is unknown only on 404 with the hub's own not-found body", async () => {
    expect(await classifyHubReply(UNKNOWN())).toBe("unknown");
    // A closed lookup path, a proxy or another server also answers 404: not an answer.
    expect(await classifyHubReply(text(404, "unknown path"))).toBe("unavailable");
    expect(await classifyHubReply(text(404, `transaction not found${"x".repeat(1000)}`))).toBe(
      "unavailable",
    );
  });

  it("is no answer for a reply not shaped like the hub's", async () => {
    const replies = [
      octet(null, null), // no height
      octet(null, "abc"),
      octet(null, "12"), // empty body at a real height
      text(200, ""), // wrong content type
      text(502, "indexer unavailable"),
      text(503, "too many lookups in flight"),
      text(500, "boom"),
    ];
    for (const res of replies) expect(await classifyHubReply(res)).toBe("unavailable");
  });
});

/** A hub stub: records each request and answers with `reply`. */
function stubHub(reply: () => Response | Promise<Response>) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    return reply();
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
}

describe("the client", () => {
  it("posts the wire hash to /transaction as octet-stream", async () => {
    const { fetch, requests } = stubHub(QUEUED);
    const hub = new ZeroIndexerHub({ url: "https://hub.test/", fetch });
    expect((await hub.lookup(TXID.toUpperCase())).answer).toBe("queued");
    expect(requests).toHaveLength(1);
    const [sent] = requests;
    expect(sent?.url).toBe("https://hub.test/transaction");
    expect(sent?.init.method).toBe("POST");
    expect(new Headers(sent?.init.headers).get("content-type")).toBe("application/octet-stream");
    expect(Array.from(sent?.init.body as Uint8Array)).toEqual(Array.from(hubWireHash(TXID)));
  });

  it("caches each answer for its own window", async () => {
    let now = 1_000_000;
    const { fetch, requests } = stubHub(QUEUED);
    const hub = new ZeroIndexerHub({ url: "https://hub.test", fetch, now: () => now });
    await hub.lookup(TXID);
    now += HUB_ANSWER_TTL_MS.queued - 1;
    await hub.lookup(TXID);
    expect(requests).toHaveLength(1);
    now += 2;
    await hub.lookup(TXID);
    expect(requests).toHaveLength(2);
  });

  it("asks once for concurrent lookups of one txid", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { fetch, requests } = stubHub(async () => {
      await gate;
      return UNKNOWN();
    });
    const hub = new ZeroIndexerHub({ url: "https://hub.test", fetch });
    const all = Promise.all([hub.lookup(TXID), hub.lookup(TXID), hub.lookup(TXID)]);
    release();
    expect((await all).map((a) => a.answer)).toEqual(["unknown", "unknown", "unknown"]);
    expect(requests).toHaveLength(1);
  });

  it("refuses beyond its budget without contacting the hub", async () => {
    let now = 0;
    const { fetch, requests } = stubHub(UNKNOWN);
    const hub = new ZeroIndexerHub({
      url: "https://hub.test",
      fetch,
      now: () => now,
      burst: 2,
      perSecond: 1,
    });
    const ids = ["a", "b", "c"].map((c) => c.repeat(64));
    const answers = [];
    for (const id of ids) answers.push((await hub.lookup(id)).answer);
    expect(answers).toEqual(["unknown", "unknown", "unavailable"]);
    expect(requests).toHaveLength(2);
    now += 1_000;
    expect((await hub.lookup("d".repeat(64))).answer).toBe("unknown");
    expect(requests).toHaveLength(3);
  });

  it("holds at most maxInFlight requests at once", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { fetch, requests } = stubHub(async () => {
      await gate;
      return UNKNOWN();
    });
    const hub = new ZeroIndexerHub({ url: "https://hub.test", fetch, maxInFlight: 2, burst: 10 });
    const pending = ["a", "b", "c"].map((c) => hub.lookup(c.repeat(64)));
    const third = await pending[2];
    expect(third?.answer).toBe("unavailable");
    expect(requests).toHaveLength(2);
    release();
    await Promise.all(pending);
  });

  it("answers unavailable on a network error or a timeout, never rejecting", async () => {
    const failing = new ZeroIndexerHub({
      url: "https://hub.test",
      fetch: (() => Promise.reject(new TypeError("fetch failed"))) as typeof globalThis.fetch,
    });
    expect((await failing.lookup(TXID)).answer).toBe("unavailable");

    const hanging = new ZeroIndexerHub({
      url: "https://hub.test",
      timeoutMs: 20,
      fetch: ((_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        })) as typeof globalThis.fetch,
    });
    expect((await hanging.lookup(TXID)).answer).toBe("unavailable");
  });

  it("reads no more of a body than it needs", async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    const hub = new ZeroIndexerHub({
      url: "https://hub.test",
      fetch: (async () => octet(endless, "0")) as typeof globalThis.fetch,
    });
    expect((await hub.lookup(TXID)).answer).toBe("published");
    expect(pulled).toBeLessThan(5);
  });

  it("logs nothing, so no txid can reach a log", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const { fetch } = stubHub(UNKNOWN);
    const hub = new ZeroIndexerHub({ url: "https://hub.test", fetch, burst: 1 });
    await hub.lookup(TXID);
    await hub.lookup("e".repeat(64)); // over budget
    const failing = new ZeroIndexerHub({
      url: "https://hub.test",
      fetch: (() => Promise.reject(new Error(`boom ${TXID}`))) as typeof globalThis.fetch,
    });
    await failing.lookup(TXID);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    for (const spy of spies) spy.mockRestore();
  });

  it("refuses a malformed txid before anything else", async () => {
    const { fetch, requests } = stubHub(UNKNOWN);
    const hub = new ZeroIndexerHub({ url: "https://hub.test", fetch });
    await expect(hub.lookup("../transaction")).rejects.toThrow(TypeError);
    expect(requests).toHaveLength(0);
  });
});
