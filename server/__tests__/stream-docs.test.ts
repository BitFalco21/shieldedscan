import { describe, expect, it } from "vitest";
import { API_GROUPS, curlCommand } from "@/api-catalogue";
import { mcpToolSpecs } from "@/api-catalogue/mcp-tools";
import { HELD_BLOCKS } from "../stream/blocks";
import { channelSet, EventLog, KEEP_EVENTS, KEEP_SEC } from "../stream/event-log";
import { CHANNEL_LIMITS, CHANNELS, DEFAULT_CHANNELS } from "../stream/events";
import { BEHIND_DOUBT_SEC, Feed } from "../stream/feed";
import { SSE } from "../stream/format";
import { HEARTBEAT_EVERY_MS } from "../stream/service";
import { WatchError } from "../stream/watch-command";
import { MAX_PENDING_TOLD } from "../stream/payments";
import { MAX_TOLD } from "../stream/watcher";
import { V1_STREAM_LIMITS } from "../v1/descriptor";
import type { V1TransactionListItem } from "../v1/dto";
import { documentedExample, shapeOf } from "./support/documented-shape";
import { FakeIndex, Server, Wallet } from "./support/watching-wallet";
import { chain, pendingRow, watchSpan } from "./support/stream-chain";

/** `/api-docs` describes the stream the service really sends. */

const T = 1_798_000_000;
type Shown = { event: string; data: Record<string, unknown> };
const endpoint = API_GROUPS.flatMap((g) => g.endpoints).find((e) => e.path === "/v1/stream")!;
const documented = [
  ...endpoint.stream!.example.matchAll(/^id: \S+\nevent: (.+)\ndata: (.+)$/gm),
].map((m) => ({ type: m[1]!, data: JSON.parse(m[2]!) as Record<string, unknown> }));

describe("the documented stream", () => {
  const log = new EventLog("run");
  const feed = new Feed(log, T);
  const blocks = (forks: string, now: number) =>
    feed.onBlocks({ blocks: chain(100, forks), nodeTip: null }, now);
  const pending = (now: number, over = {}, rows = [pendingRow(1)]) => {
    feed.pendingWindowStart(now);
    feed.onPending({ span: watchSpan({ lastPollAt: now, ...over }), rows }, now);
  };
  blocks("aa", T);
  pending(T, {}, []);
  const hello = feed.hello(DEFAULT_CHANNELS, 0, false, T);
  const heartbeat = feed.heartbeat(DEFAULT_CHANNELS, T);
  pending(T + 1);
  blocks("aab", T + 1);
  blocks("aac", T + 2);
  pending(T + 3, { closedAt: T + 1 });
  pending(T + 4, { id: 8 });
  const sent = [
    ...log
      .after(0, channelSet(CHANNELS), 1e9, SSE)!
      .frames.join("")
      .matchAll(/^event: (.+)\ndata: (.+)$/gm),
  ].map((m) => ({ type: m[1]!, data: JSON.parse(m[2]!) as Record<string, unknown> }));

  it("shows a hello of the shape and with the limits the service sends", () => {
    const example = documentedExample("/v1/stream");
    expect(shapeOf(example)).toEqual(shapeOf(JSON.parse(JSON.stringify(hello))));
    for (const channel of DEFAULT_CHANNELS)
      expect(example.channels[channel].limits).toBe(CHANNEL_LIMITS[channel]);
  });

  it("shows every event type, each of the shape the service sends", () => {
    const real = [...sent, { type: "heartbeat", data: { ...heartbeat } }];
    expect(new Set(documented.map((e) => e.type))).toEqual(
      new Set(["block", "reorg", "transaction", "gap", "heartbeat", "reset", "mined", "swap"]),
    );
    for (const { type, data } of documented) {
      if (["reset", "mined", "swap"].includes(type)) continue;
      const shapes = real.filter((e) => e.type === type).map((e) => shapeOf(e.data));
      expect(shapes, type).toContainEqual(shapeOf(data));
    }
  });

  it("shows mined transactions and swaps as their own endpoints document them", () => {
    const shown = (type: string) => documented.find((e) => e.type === type)!.data;
    const { block, transactions } = shown("mined") as {
      block: Record<string, unknown>;
      transactions: Record<string, unknown>[];
    };
    const announced = documented.find((e) => e.type === "block")!.data;
    expect(Object.keys(block).every((key) => key in announced)).toBe(true);
    const item: V1TransactionListItem = {
      txid: "",
      blockHeight: 0,
      blockHash: "",
      timestamp: 0,
      sizeBytes: 0,
      kind: "mixed",
      direction: "shielded",
      pools: ["ironwood"],
      feeZat: 0,
    };
    expect(shapeOf(transactions)).toEqual(shapeOf([item]));
    expect(transactions.every((tx) => tx.blockHash === block.hash)).toBe(true);
    const { revised, ...transfer } = shown("swap");
    expect(revised).toBe(false);
    expect(transfer).toEqual(documentedExample("/v1/crosschain/transfers").items[0]);
  });

  it("names every channel and what each cannot promise", () => {
    const { description } = endpoint.params!.find((p) => p.name === "channels")!;
    for (const channel of CHANNELS) {
      expect(description).toContain(`\`${channel}\``);
      expect(CHANNEL_LIMITS[channel]).not.toBe("");
    }
    expect(description).toContain(`Default: \`${DEFAULT_CHANNELS.join(",")}\``);
  });

  it("states the service's own numbers", () => {
    const notes = endpoint.notes!.join("\n");
    expect(notes).toContain(`newest ${HELD_BLOCKS} blocks`);
    expect(notes).toContain(`at most ${KEEP_EVENTS.toLocaleString("en-US")} per channel`);
    expect(notes).toContain(`more than ${V1_STREAM_LIMITS.openAtOnce.perIp} connections`);
    expect(notes).toContain(`behind our node for ${BEHIND_DOUBT_SEC} seconds`);
    expect(KEEP_SEC).toBe(600);
    expect(notes).toContain("kept for ten minutes");
    expect(notes).toContain(`every ${HEARTBEAT_EVERY_MS / 1000} seconds`);
  });

  it("shows every WebSocket message in the shape the service sends", async () => {
    const socket = API_GROUPS.flatMap((g) => g.endpoints).find((e) => e.id === "stream-websocket")!;
    const shown = socket.stream!.example.split("\n\n").map((line) => JSON.parse(line) as Shown);
    const index = new FakeIndex();
    index.add("a100");
    const server = new Server(index, "run");
    server.readMovements();
    const wallet = new Wallet(index, server, ["mine"]);
    wallet.connect();
    wallet.watch(null, 1);
    server.payments.onRead(
      {
        span: watchSpan(),
        rows: [
          {
            txid: "p",
            firstSeen: T,
            goneAt: null,
            stored: true,
            minedHeight: null,
            minedHash: null,
            goneBlockAt: null,
          },
        ],
      },
      T,
    );
    server.payments.toLoad(1);
    server.payments.onLoaded("p", { spends: [], pays: [[0, "mine", 5]] });
    server.payments.roundDone(true, T);
    index.add("a101", [{ key: "mine", txid: "t", coinbase: true, receivedZat: 1, sentZat: 0 }]);
    server.readBlocks();
    server.readMovements();
    const real = [
      ...wallet.messages,
      { event: "error", data: new WatchError("busy", "why", 2).event },
      { event: "closing", data: { reason: "lifetime", retryMs: 1 } },
    ];
    for (const { event, data } of shown) {
      const shapes = real.filter((m) => m.event === event).map((m) => shapeOf(m.data));
      expect(shapes, event).toContainEqual(shapeOf(data));
    }
    expect(shown.map((m) => m.event)).toEqual([
      "watching",
      "block",
      "addresses",
      "pending",
      "error",
      "closing",
    ]);
    expect(JSON.parse(socket.exampleResponse)).toEqual(shown[0]!.data);
    expect(curlCommand(socket)).toMatch(/^npx wscat -c wss:\/\/\S+\/v1\/stream$/);
    const notes = socket.notes!.join("\n");
    expect(notes).toContain(`Above ${MAX_TOLD} movements the list`);
    expect(notes).toContain(`Above ${MAX_PENDING_TOLD} movements the addresses`);
    expect(socket.description).toContain(
      `up to ${V1_STREAM_LIMITS.watching.addresses} transparent`,
    );
  });

  it("copies as a curl that shows events as they come, and is no tool", () => {
    expect(curlCommand(endpoint)).toMatch(/^curl -N \S+\/v1\/stream$/);
    expect(mcpToolSpecs().flatMap((t) => t.views.map((v) => v.endpoint.id))).not.toContain(
      "stream",
    );
  });
});
