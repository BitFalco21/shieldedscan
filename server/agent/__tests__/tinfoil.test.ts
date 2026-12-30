import { describe, expect, it } from "vitest";
import { HostSilent } from "../abort";
import { AttestedHost, type AttestedConnection } from "../tinfoil";

/** The connection's own rules; the proof itself is the library's, checked live and not here. */

const live = () => ({ body: "{}", signal: new AbortController().signal });

function connection(answer: () => Promise<Response>): AttestedConnection & { urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    baseURL: "https://router.example/",
    fetch: (url) => {
      urls.push(url);
      return answer();
    },
  };
}

describe("AttestedHost", () => {
  it("sends nothing when the proof fails, and tries the proof again next time", async () => {
    const good = connection(async () => new Response("ok"));
    let opened = 0;
    const host = new AttestedHost(async () => {
      if (++opened === 1) throw new Error("attestation failed");
      return good;
    });
    await expect(host.post("/chat/completions", live())).rejects.toThrow("attestation failed");
    expect(good.urls).toEqual([]);
    expect((await host.post("/chat/completions", live())).status).toBe(200);
    expect(good.urls).toEqual(["https://router.example/v1/chat/completions"]);
  });

  it("proves the host once for many questions asked together", async () => {
    let opened = 0;
    const host = new AttestedHost(async () => {
      opened++;
      return connection(async () => new Response("ok"));
    });
    host.warm();
    await Promise.all([host.post("/a", live()), host.post("/b", live())]);
    expect(opened).toBe(1);
  });

  it("opens a new connection after one breaks, but not after an error status", async () => {
    let opened = 0;
    const answers = [
      async () => new Response("busy", { status: 429 }),
      async () => Promise.reject(new TypeError("socket closed")),
      async () => new Response("ok"),
    ];
    const host = new AttestedHost(async () => {
      opened++;
      return connection(() => answers.shift()!());
    });
    expect((await host.post("/a", live())).status).toBe(429);
    await expect(host.post("/a", live())).rejects.toThrow("socket closed");
    expect(opened).toBe(1);
    expect((await host.post("/a", live())).status).toBe(200);
    expect(opened).toBe(2);
  });

  it("keeps the connection when a reader stops their own answer", async () => {
    let opened = 0;
    const stop = new AbortController();
    const host = new AttestedHost(async () => {
      opened++;
      return connection(async () => {
        if (opened === 1 && !stop.signal.aborted) {
          stop.abort();
          throw new DOMException("aborted", "AbortError");
        }
        return new Response("ok");
      });
    });
    await expect(host.post("/a", { signal: stop.signal })).rejects.toThrow();
    await host.post("/a", live());
    expect(opened).toBe(1);
  });

  it("does not hold a reader who left while the proof was being fetched", async () => {
    const host = new AttestedHost(() => new Promise(() => {}));
    const leaving = new AbortController();
    const asked = host.post("/a", { signal: leaving.signal });
    leaving.abort();
    await expect(asked).rejects.toThrow();
  });

  it("leaves a machine that went silent, before its answer or in the middle of it", async () => {
    let opened = 0;
    const host = new AttestedHost(async () => {
      opened++;
      return connection(async () => (opened === 1 ? new Promise(() => {}) : new Response("ok")));
    });
    const hung = new AbortController();
    void host.post("/a", { signal: hung.signal }).catch(() => {});
    await Promise.resolve();
    hung.abort(new HostSilent("nothing came"));
    const halfway = new AbortController();
    expect((await host.post("/a", { signal: halfway.signal })).status).toBe(200);
    expect(opened).toBe(2);
    halfway.abort(new HostSilent("the rest never came"));
    await host.post("/a", live());
    expect(opened).toBe(3);
  });
});
