import type { MonthEnd, PastBalance, PastBlock } from "../../past-balances";
import type { V1AddressWindowDeps } from "../../v1/address-windows";
import type { V1RichListMonthsDeps } from "../../v1/rich-list-months";

const ZEC = 100_000_000;
const TIP = 3_440_000;

const block = (height: number): PastBlock => ({
  height,
  hash: height.toString(16).padStart(64, "0"),
  timestamp: 1_609_545_540,
  tip: TIP,
});

/** One balance for any address at any moment: 52,235.09982297 ZEC, last moved two blocks before. */
export function pastBalancesFixture(): Pick<V1AddressWindowDeps, "balance" | "blocks"> {
  return {
    balance: async (_pool, _address, height): Promise<PastBalance> => ({
      status: "measured",
      balanceZat: 5_223_509_982_297,
      lastChangeHeight: height - 2,
    }),
    blocks: { atTime: async () => block(1_096_000), atHeight: async (_pool, h) => block(h) },
  };
}

/** Every month, a hundred more holders in each than in the one before. */
export function monthEndsFixture(): Pick<V1RichListMonthsDeps, "monthEnds" | "monthTop"> {
  return {
    monthEnds: async (_pool, from, to) => {
      const months: MonthEnd[] = [];
      const start = Date.UTC(2016, 9, 1);
      for (let i = 0; ; i += 1) {
        const month = new Date(Date.UTC(2016, 9 + i, 1)).toISOString().slice(0, 10);
        if (month >= to) return months;
        if (month < from) continue;
        months.push({
          month,
          height: Math.round((Date.UTC(2016, 10 + i, 1) - start) / 75_000),
          unattributedZat: 804 * ZEC,
          bands: [1_000, 500, 200, 100, 50, 10, 2].map((n, band) => ({
            fromZat: band === 0 ? 0 : 10 ** (band - 1) * ZEC,
            addresses: n + (band === 0 ? i * 100 : 0),
            totalZat: n * 1_000 * ZEC,
          })),
          topZat: [
            { count: 10, totalZat: 465_500 * ZEC },
            { count: 100, totalZat: 931_000 * ZEC },
            { count: 1000, totalZat: 1_862_000 * ZEC },
          ],
        });
      }
    },
    monthTop: async (_pool, _month, after, limit) =>
      Array.from({ length: Math.min(limit, 3) }, (_, i) => ({
        rank: after + i + 1,
        address: ["t3aPMe94jMKyrgkbH5SSukimvdMFJ59EFhP", "t1hist2", "t1hist3"][i]!,
        balanceZat: (400_000 - i * 1_000) * ZEC,
      })),
  };
}
