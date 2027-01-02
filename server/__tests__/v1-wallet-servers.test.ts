import { describe, expect, it } from "vitest";
import type { WalletServerReport } from "@/domain";
import { getWalletServers } from "@/fixtures";
import { v1WalletServerRoutes } from "../v1/wallet-servers";
import { walletServerReader, walletServerRoutes } from "../wallet-check/routes";

const NOW = 1_800_000_000;
const PATH = "/v1/wallet-servers";
const ask = (report: WalletServerReport, path = PATH) =>
  v1WalletServerRoutes({ report: async () => report }).request(path);
const broken = { query: () => Promise.reject(new Error("down")) };

describe("/v1/wallet-servers", () => {
  it("says what each server sent, in the order of the alphabet", async () => {
    const report = getWalletServers(NOW);
    const res = await ask(report);
    expect(res.status).toBe(200);
    const { data, unknowns } = await res.json();
    const hosts = data.servers.map((s: { host: string }) => s.host);
    expect(hosts).toEqual([...hosts].sort());
    expect(data).toMatchObject({ stale: false, discardedSince: 0, run: { toHeight: 2_481_030 } });
    const of = (host: string) => data.servers[hosts.indexOf(host)];
    expect(of("short.example")).toMatchObject({
      state: "warning",
      faultKinds: ["tx-missing"],
      faults: [{ height: 2_481_028, kind: "tx-missing" }],
      last7d: { checks: 168, answered: 168, complete: 166, warnings: 2 },
    });
    expect(of("checking.example")).toMatchObject({ faultKinds: [], faults: [] });
    const silent = hosts.indexOf("silent.example");
    expect(unknowns[`data.servers.${silent}.tip`]).toBe("unmeasured");
    expect(unknowns[`data.servers.${silent}.reason`]).toBeUndefined();
    expect(unknowns["data.servers.0.reason"]).toBe("nonexistent");
  });

  it("gives every null a reason", async () => {
    const { data, unknowns } = await (await ask(getWalletServers(NOW))).json();
    data.servers.forEach((s: Record<string, unknown>, i: number) => {
      for (const [key, value] of Object.entries(s))
        expect(`data.servers.${i}.${key}` in unknowns, key).toBe(value === null);
    });
  });

  it("says that it is old, and that nothing was checked yet", async () => {
    const old = { ...getWalletServers(NOW), asOf: NOW + 4 * 3_600 };
    expect((await (await ask(old)).json()).data.stale).toBe(true);
    const none = { run: null, servers: [], dayChecks: [], discardedSince: 0, asOf: NOW };
    const body = await (await ask(none)).json();
    expect(body.data.run).toBeNull();
    expect(body.unknowns["data.run"]).toBe("unmeasured");
  });

  it("refuses a parameter it does not know, such as a request to sort", async () => {
    expect((await ask(getWalletServers(NOW), `${PATH}?sort=fastest`)).status).toBe(400);
  });

  it("is an outage when the tables cannot be read, never an empty list", async () => {
    const reader = walletServerReader(broken);
    expect((await v1WalletServerRoutes(reader).request(PATH)).status).toBe(503);
    expect((await walletServerRoutes(reader).request("/chain/wallet-servers")).status).toBe(503);
  });
});
