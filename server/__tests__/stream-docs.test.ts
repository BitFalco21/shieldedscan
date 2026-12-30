import { describe, expect, it } from "vitest";
import { API_GROUPS, curlCommand } from "@/api-catalogue";
import { mcpToolSpecs } from "@/api-catalogue/mcp-tools";
import { HELD_BLOCKS } from "../stream/blocks";
import { channelSet, EventLog, KEEP_EVENTS, KEEP_SEC } from "../stream/event-log";
import { CHANNEL_LIMITS, CHANNELS } from "../stream/events";
import { BEHIND_DOUBT_SEC, Feed } from "../stream/feed";
import { HEARTBEAT_EVERY_MS } from "../stream/service";
import { V1_STREAM_LIMITS } from "../v1/descriptor";
import { documentedExample, shapeOf } from "./support/documented-shape";
import { chain, pendingRow, watchSpan } from "./support/stream-chain";

/** `/api-docs` describes the stream the service really sends. */

const T = 1_798_000_000;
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
  const hello = feed.hello(CHANNELS, 0, false, T);
  const heartbeat = feed.heartbeat(CHANNELS, T);
  pending(T + 1);
  blocks("aab", T + 1);
  blocks("aac", T + 2);
  pending(T + 3, { closedAt: T + 1 });
  pending(T + 4, { id: 8 });
  const sent = [
    ...log
      .after(0, channelSet(CHANNELS), 1e9)!
      .bytes!.toString()
      .matchAll(/^event: (.+)\ndata: (.+)$/gm),
  ].map((m) => ({ type: m[1]!, data: JSON.parse(m[2]!) as Record<string, unknown> }));

  it("shows a hello of the shape and with the limits the service sends", () => {
    const example = documentedExample("/v1/stream");
    expect(shapeOf(example)).toEqual(shapeOf(JSON.parse(JSON.stringify(hello))));
    for (const channel of CHANNELS)
      expect(example.channels[channel].limits).toBe(CHANNEL_LIMITS[channel]);
  });

  it("shows every event type, each of the shape the service sends", () => {
    const real = [...sent, { type: "heartbeat", data: { ...heartbeat } }];
    expect(new Set(documented.map((e) => e.type))).toEqual(
      new Set(["block", "reorg", "transaction", "gap", "heartbeat", "reset"]),
    );
    for (const { type, data } of documented) {
      if (type === "reset") continue;
      const shapes = real.filter((e) => e.type === type).map((e) => shapeOf(e.data));
      expect(shapes, type).toContainEqual(shapeOf(data));
    }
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

  it("copies as a curl that shows events as they come, and is no tool", () => {
    expect(curlCommand(endpoint)).toMatch(/^curl -N \S+\/v1\/stream$/);
    expect(mcpToolSpecs().flatMap((t) => t.views.map((v) => v.endpoint.id))).not.toContain(
      "stream",
    );
  });
});
