import { afterEach, describe, expect, it, vi } from "vitest";
import { getDataSource } from "@/data";
import NameImage from "../name/[name]/opengraph-image";
import { GET as quantumCard } from "../quantum/card/route";
import TxImage from "../tx/[txid]/opengraph-image";

/** How long a CDN may keep each share image, and where a card with nothing to state points. */

const shared = (res: Response) =>
  Number(/s-maxage=(\d+)/.exec(res.headers.get("cache-control")!)?.[1]);
const txImage = (txid: string) => TxImage({ params: Promise.resolve({ txid }) });

afterEach(() => vi.restoreAllMocks());

describe("share cards", () => {
  it("keeps a final transaction's card for a day, and any other for minutes", async () => {
    const data = getDataSource();
    const { height } = await data.getChainInfo();
    const [tx] = await data.listLatestTransactions(1);
    const at = (blockHeight: number | null) =>
      vi.spyOn(data, "getTransaction").mockResolvedValue({ ...tx!, blockHeight });

    at(height - 100);
    expect(shared(await txImage(tx!.txid))).toBe(86_400);
    at(height - 99);
    expect(shared(await txImage(tx!.txid))).toBe(300);
    at(null);
    expect(shared(await txImage(tx!.txid))).toBe(300);
  });

  it("keeps the card of an unknown transaction for a minute, since it may arrive", async () => {
    expect(shared(await txImage("0".repeat(64)))).toBe(60);
  });

  it("never serves a name's card past five minutes: a name can move", async () => {
    const res = await NameImage({ params: Promise.resolve({ name: "zenith" }) });
    expect(res.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=300");
  });

  it("sends the quantum card without figures to the site's card, on the reader's own host", async () => {
    vi.spyOn(getDataSource(), "getQuantumChainAnalytics").mockRejectedValue(
      Object.assign(new Error("timed out"), { name: "TimeoutError" }),
    );
    const res = await quantumCard();
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/og.png");
  });
});
