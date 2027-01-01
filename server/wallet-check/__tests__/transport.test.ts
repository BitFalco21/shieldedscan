import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createSecureServer, type Http2SecureServer, type ServerHttp2Stream } from "node:http2";
import type { AddressInfo, LookupFunction } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { askInfo, blockRange } from "../ask";
import { checkServer, pieces } from "../check-server";
import { callServer, type NoAnswerReason } from "../grpc-stream";
import { isPublicAddress } from "../public-address";
import { expectedBlock } from "../truth";
import real from "./real-blocks.json";

/** A wallet server on this machine that answers as each test says, over real TLS and HTTP/2. */
let server: Http2SecureServer;
let ca: string;
let port: number;
let answer: (stream: ServerHttp2Stream, method: string) => void = () => {};
const toThisMachine: LookupFunction = (_host, options, callback) =>
  options.all === true
    ? callback(null, [{ address: "127.0.0.1", family: 4 }])
    : callback(null, "127.0.0.1", 4);

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "wallet-check-"));
  const [key, cert] = [join(dir, "key"), join(dir, "cert")];
  execFileSync(
    "openssl",
    `req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout ${key} -out ${cert}`.split(
      " ",
    ),
    { stdio: "ignore" },
  );
  ca = readFileSync(cert, "utf8");
  server = createSecureServer({ key: readFileSync(key), cert: ca });
  rmSync(dir, { recursive: true });
  server.on("stream", (stream, headers) => {
    stream.on("error", () => {});
    answer(stream, String(headers[":path"]).split("/").at(-1)!);
  });
  server.on("sessionError", () => {});
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server.close());

const options = () => ({ timeoutMs: 400, maxBytes: 1000, lookup: toThisMachine, ca });
const here = () => ({ host: "localhost", port });
const frame = (message: Buffer): Buffer => {
  const head = Buffer.alloc(5);
  head.writeUInt32BE(message.length, 1);
  return Buffer.concat([head, message]);
};
const reply = (stream: ServerHttp2Stream, body: Buffer, status = "0"): void => {
  stream.respond({ ":status": 200 }, { waitForTrailers: true });
  stream.on("wantTrailers", () =>
    stream.sendTrailers({ "grpc-status": status, "grpc-message": "<b>" }),
  );
  stream.end(body);
};
/** `LightdInfo` with a version, a vendor and a tip. */
const info = (tip: number, vendor = "Test"): Buffer => {
  const varint: number[] = [];
  for (let n = tip; ; n = Math.floor(n / 128)) {
    varint.push(n > 127 ? (n % 128) + 128 : n);
    if (n <= 127) break;
  }
  const text = Buffer.from(vendor, "latin1");
  return frame(
    Buffer.concat([
      Buffer.from([0x0a, 1, 0x31, 0x12, text.length]),
      text,
      Buffer.from([0x38, ...varint]),
    ]),
  );
};

describe("one call to a server we do not trust", () => {
  it.each<[NoAnswerReason, typeof answer]>([
    ["oversize", (s) => reply(s, Buffer.alloc(1001))],
    ["timeout", () => {}],
    ["timeout", (s) => s.respond({ ":status": 200 })],
    ["refused", (s) => reply(s, Buffer.alloc(0), "14")],
    ["refused", (s) => s.respond({ ":status": 500 }, { endStream: true })],
    ["unreachable", (s) => s.close(2)],
  ])("%s", async (reason, behave) => {
    answer = behave;
    await expect(callServer(here(), "Any", Buffer.alloc(0), options())).rejects.toMatchObject({
      reason,
      message: reason,
    });
  });

  it("does not knock inside our own network, whatever the name points to", async () => {
    answer = (s) => reply(s, Buffer.from("x"));
    const { lookup: _, ...normal } = options();
    await expect(callServer(here(), "Any", Buffer.alloc(0), normal)).rejects.toMatchObject({
      reason: "unreachable",
    });
    for (const inside of [
      "127.0.0.1",
      "10.1.2.3",
      "172.18.0.2",
      "192.168.1.1",
      "169.254.1.1",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
    ])
      expect(isPublicAddress(inside), inside).toBe(false);
    for (const outside of ["1.1.1.1", "172.32.0.1", "2606:4700::1111", "::ffff:1.1.1.1"])
      expect(isPublicAddress(outside), outside).toBe(true);
  });

  it("gives no answer when it does not say how far it is", async () => {
    answer = (s) => reply(s, frame(Buffer.alloc(0)));
    await expect(askInfo(here(), options())).rejects.toMatchObject({ reason: "unreadable" });
  });

  it("keeps a stranger's text short and plain", async () => {
    answer = (s) => reply(s, info(5, `A\u0007\u001b[31m\u00e9${"b".repeat(80)}`));
    const { software, tip } = await askInfo(here(), options());
    expect(software).toBe(`A31m${"b".repeat(56)}`);
    expect(tip).toBe(5);
  });
});

describe("one server, asked for real blocks", () => {
  const block = expectedBlock(real[3]!.node);
  const good = Buffer.from(real[3]!.compact, "base64");
  const withTip = (tip: number, blocks: Buffer) => (s: ServerHttp2Stream, method: string) =>
    reply(s, method === "GetLightdInfo" ? info(tip) : blocks);
  const check = () => checkServer(here(), [block], { ...options(), maxBytes: 1e6 });

  it("is complete when it sends what our node has", async () => {
    answer = withTip(block.height, good);
    expect(await check()).toMatchObject({
      info: { software: "Test", tip: block.height },
      attempt: {
        kind: "answer",
        behind: false,
        comparison: { faults: [], range: { from: block.height, to: block.height } },
      },
      unknownFields: [],
    });
  });

  it("is only behind when it says that it has not got so far", async () => {
    answer = withTip(block.height - 1, Buffer.alloc(0));
    expect((await check()).attempt).toMatchObject({
      behind: true,
      comparison: { faults: [], range: null },
    });
  });

  it("has a fault when it says it has the block and does not send it", async () => {
    answer = withTip(block.height, Buffer.alloc(0));
    expect((await check()).attempt).toMatchObject({
      behind: false,
      comparison: { faults: [{ kind: "block-missing" }] },
    });
  });

  it("gives no answer when what it sends cannot be read", async () => {
    answer = withTip(block.height, good.subarray(0, -1));
    expect((await check()).attempt).toEqual({ kind: "no_answer", reason: "unreadable" });
  });

  it("is asked in pieces that fit, so that busy blocks are no fault of a server", () => {
    const busy = { ...block, txs: Array.from({ length: 200 }, () => block.txs.at(-1)!) };
    const range = Array.from({ length: 40 }, (_, i) => ({ ...busy, height: i }));
    const parts = pieces(range);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flat()).toEqual(range);
    expect(pieces([block, block])).toHaveLength(1);
    expect(pieces([])).toEqual([]);
  });

  it("writes a range as a wallet does", () => {
    expect(blockRange(1, 300).toString("hex")).toBe("0a0208011203" + "08ac02");
  });
});
