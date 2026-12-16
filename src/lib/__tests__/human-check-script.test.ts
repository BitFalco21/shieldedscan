import { describe, expect, it, vi } from "vitest";
import { CHECK_MESSAGES, CHECK_SCRIPT, MAX_SOLVES } from "../human-check-script";
import { NO_SCRIPT_MESSAGE, checkPage } from "../human-check-page";

/** The page's own script against a server that answers as told. */
const PAGE = "https://explorer.example//other.example/x?before=1";
const PUZZLES = ["a", "b", "c", "d", "e", "f"].map((c) => c.repeat(64));

type Reply = { status: number; text?: string };

async function visit(replies: Reply[], stuck = false) {
  const html = new DOMParser().parseFromString(checkPage(PUZZLES[0]!, stuck), "text/html");
  const reload = vi.fn();
  const sent: { url: string; value: string }[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    sent.push({ url, value: (init.headers as Record<string, string>)["x-human-check"]! });
    const reply = replies[sent.length - 1];
    if (!reply) throw new Error("offline");
    return { status: reply.status, text: async () => reply.text ?? "" };
  };
  const status = html.getElementById("status")!;
  const retry = html.getElementById("retry") as HTMLButtonElement;
  expect(status.textContent).toMatch(/needs JavaScript and a current browser/);
  new Function("document", "location", "fetch", CHECK_SCRIPT)(
    html,
    { href: PAGE, pathname: "//other.example/x", search: "?before=1", reload },
    fetch,
  );
  const settled = () =>
    vi.waitFor(() => expect(reload.mock.calls.length > 0 || !retry.hidden).toBe(true), 5000);
  await settled();
  return { reload, sent, retry, settled, says: () => status.textContent };
}

const ok = { status: 204 };
const moved = (i: number): Reply => ({ status: 409, text: PUZZLES[i] });

describe("the check page's script", () => {
  it("sends the answer, asks whether the pass came back, then reloads", async () => {
    const { reload, sent, says } = await visit([ok, ok]);
    expect(sent.map((s) => s.value)).toEqual([expect.stringMatching(/^\d+(\.\d+){7}$/), "confirm"]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(says()).toBe(CHECK_MESSAGES.opening);
  });

  it("talks to its own address, never to a host spelled in the path", async () => {
    const { sent } = await visit([ok, ok]);
    expect(new Set(sent.map((s) => s.url))).toEqual(new Set([PAGE]));
  });

  it("goes on with the new puzzle when the address changed before either answer", async () => {
    const { reload, sent } = await visit([moved(1), ok, moved(2), ok, ok]);
    expect(reload).toHaveBeenCalledTimes(1);
    const answers = sent.map((s) => s.value).filter((value) => value !== "confirm");
    expect(new Set(answers).size).toBe(3);
  });

  it("stops after a few puzzles, leading with the address", async () => {
    const { reload, sent, says } = await visit([1, 2, 3, 4, 5].map(moved));
    expect(sent).toHaveLength(MAX_SOLVES);
    expect(reload).not.toHaveBeenCalled();
    expect(says()).toBe(CHECK_MESSAGES.moving);
    expect(CHECK_MESSAGES.moving).toMatch(/^Your network address keeps changing.*cookies/);
  });

  it("stops at once when the browser keeps no cookie", async () => {
    const { reload, sent, says } = await visit([ok, { status: 403 }]);
    expect(sent).toHaveLength(2);
    expect(reload).not.toHaveBeenCalled();
    expect(says()).toBe(CHECK_MESSAGES.cookies);
  });

  it.each([
    [429, CHECK_MESSAGES.busy],
    [500, CHECK_MESSAGES.failed],
  ])("says what a %i means", async (status, message) => {
    expect((await visit([{ status }])).says()).toBe(message);
  });

  it("offers another try after a lost connection", async () => {
    const { retry, reload, says } = await visit([]);
    expect(says()).toBe(CHECK_MESSAGES.failed);
    retry.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("sent back as stuck, waits for the visitor before solving again", async () => {
    const { sent, retry, reload, says } = await visit([ok, ok], true);
    expect(sent).toEqual([]);
    expect(says()).toBe(CHECK_MESSAGES.moving);
    retry.click();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1), 5000);
    expect(sent).toHaveLength(2);
  });
});

it("the page explains itself before any script runs", () => {
  expect(checkPage(PUZZLES[0]!, false)).toContain(
    `<p id="status" role="status">${NO_SCRIPT_MESSAGE}</p>`,
  );
});
