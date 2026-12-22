import { describe, expect, it, vi } from "vitest";
import { ShieldedAddressPage } from "@/features/address/ShieldedAddressPage";
import { TransparentAddressPage } from "@/features/address/TransparentAddressPage";
import Page from "../address/[addr]/page";

/**
 * A shielded address is never looked up — there is nothing to look up by design. The page
 * consults `classifyZcashAddress` first, so a shielded address renders its explanatory page
 * whatever the API would answer.
 */

const getAddress = vi.fn(async (_address: string): Promise<unknown> => {
  throw new Error("a shielded address must not reach the data source");
});
const getAddressTransactions = vi.fn(async (): Promise<unknown> => ({
  items: [],
  nextCursor: null,
  prevCursor: null,
}));
const getChainInfo = vi.fn(async (): Promise<unknown> => ({ lastBlockTimestamp: 1, priceUsd: 2 }));

vi.mock("@/data", () => ({
  getDataSource: () => ({ getAddress, getAddressTransactions, getChainInfo }),
}));

const props = (addr: string) => ({
  params: Promise.resolve({ addr }),
  searchParams: Promise.resolve({}),
});

describe("/address/[addr] with a shielded address", () => {
  it.each([
    [
      "unified",
      "u1a4w9rqrv2knrp58qa5cwak545ul30rq4txh0nfs7hytjxlpcpswhzpattjx9w7c6tcvdw4n5rk92qqln7wc7yfzsdf9g84wf4fr7dyd7p7hup0rc4rj5sxydj98wk750q97dymkgddqs3qlfw2pkrpunle725ldf8aznfmg98g88gu5n",
    ],
    ["sapling", "zs1z7rejlpsa98s2rrrfkwmaxu53e4ue0ulcrw0h4x5g8jl04tak0d3mm47vdtahatqrlkngh9sly"],
  ])("renders the explanatory page without any data-source call (%s)", async (kind, addr) => {
    getAddress.mockClear();
    const element = await Page(props(addr));
    expect(element.type).toBe(ShieldedAddressPage);
    expect(element.props).toMatchObject({ address: addr, kind });
    expect(getAddress).not.toHaveBeenCalled();
    expect(getAddressTransactions).not.toHaveBeenCalled();
    expect(getChainInfo).not.toHaveBeenCalled();
  });
});

describe("/address/[addr] with a transparent address", () => {
  const ADDR = "t1Vydwp4z7Zk7dFMLRLU3bEUTpH5VjM3pXC";

  it("asks for the history and the tip while the address is still being read", async () => {
    let answer: (value: unknown) => void = () => {};
    getAddress.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    getAddressTransactions.mockClear();
    getChainInfo.mockClear();
    const page = Page(props(ADDR));
    await vi.waitFor(() => expect(getAddress).toHaveBeenCalled());
    await vi.waitFor(() => expect(getAddressTransactions).toHaveBeenCalledTimes(1));
    expect(getChainInfo).toHaveBeenCalledTimes(1);
    answer({ kind: "transparent", address: ADDR });
    const element = await page;
    expect(element.type).toBe(TransparentAddressPage);
    expect(element.props).toMatchObject({ txs: [], now: 1, priceUsd: 2 });
    // The early answer is the one used: nothing is asked twice.
    expect(getAddressTransactions).toHaveBeenCalledTimes(1);
  });

  it("is a plain not-found when the address is unknown, whatever its history answered", async () => {
    getAddress.mockResolvedValueOnce(undefined);
    getAddressTransactions.mockRejectedValueOnce(new Error("chain API returned HTTP 404"));
    await expect(Page(props(ADDR))).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
  });
});
