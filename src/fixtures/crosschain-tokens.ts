import type { CrossChainTokenRow, CrossChainTokenSummary, CrossChainVolumeSide } from "@/domain";
import { ZATS_PER_ZEC, protocolWindowStart } from "@/domain";
import { TIP_TIME } from "./ids";

/**
 * The tokens tab's sample data: ninety days of real swaps, rounded, per counterpart token and
 * chain (2 September → 1 December 2026, completed only), with the native-coin labels corrected.
 *
 * A summary rather than generated transfers: the tab is per-token totals, and the counts here run
 * to thousands of swaps a row, which as fixture transfers would swamp every other cross-chain
 * page. Other windows scale the ninety days by a per-row factor, so each window chip changes the
 * page and a small row drops out of the shortest one.
 *
 * Columns: asset, chain, swaps in, ZEC in, USD in, swaps out, ZEC out, USD out, wrapped.
 *
 * Beside the real rows, three shapes the ninety days happen not to show, so the page renders them
 * in every preview build: a chain's coin whose ticker no source names (`MIDEN native coin`), ZEC
 * wrapped on a second chain (Solana, beside Maya), and swaps the venue left unpriced (DAI's, whose
 * dollar figure is then a floor). THORChain's USDC and USDT are its secured assets, wrapped.
 */
type Row = [string, string, number, number, number, number, number, number, boolean?];

const NINETY_DAYS: readonly Row[] = [
  ["BTC", "BTC", 3614, 77382.62, 91039524, 4594, 62625.64, 74321575],
  ["ETH", "ETH", 8543, 75409.93, 90061174, 7990, 48659.54, 59776954],
  ["USDT", "TRON", 3221, 29080.34, 34374740, 7396, 47194.16, 55615963],
  ["USDC", "ETH", 2902, 18313.4, 21190622, 5484, 43251.02, 51552013],
  ["SOL asset", "SOL", 3384, 19450.45, 23069664, 5097, 31945.96, 35440606],
  ["USDT", "ETH", 2860, 13584.8, 15682920, 4077, 34961.98, 41347949],
  ["NEAR asset", "NEAR", 4789, 17858.29, 22138814, 2885, 8657.04, 10449528],
  ["SOL", "SOL", 5321, 9674.93, 12226400, 6842, 10587.23, 13239827],
  ["ETH asset", "ETH", 251, 16892.08, 22054465, 146, 635.15, 764474],
  ["USDC", "ARB", 1567, 4562.14, 5860768, 2318, 9335.99, 9460525],
  ["USDC", "BASE", 3465, 4298.54, 5233286, 3650, 4109.53, 4933554],
  ["ETH", "ARB", 935, 5523.61, 6661747, 549, 382.47, 466906],
  ["ETH", "BASE", 2231, 3728.32, 4611688, 1181, 716.76, 844134],
  ["TRX", "TRON", 428, 960.69, 1194025, 2020, 1961.79, 2235166],
  ["XRP", "XRP", 538, 1209.48, 1212726, 742, 903.88, 1205287],
  ["ALEO asset", "ALEO", 21, 119.32, 123802, 25, 1872.07, 1970400],
  ["LTC", "LTC", 378, 791.44, 929644, 487, 504.52, 638231],
  ["NEAR", "NEAR", 242, 165.48, 208351, 514, 950.72, 1364860],
  ["DAI", "ETH", 80, 976.78, 875501, 2, 1.03, 1267],
  ["ZEC", "MAYA", 64, 412.5, 488120, 37, 205.66, 244810, true],
  ["ZEC", "SOL", 12, 30.2, 36000, 9, 18.4, 22100, true],
  ["USDT", "ARB", 182, 100.08, 108026, 317, 388.85, 498680],
  ["ADA", "CARDANO", 45, 193.0, 240242, 16, 32.37, 39825],
  ["DOGE", "DOGE", 135, 170.61, 226129, 159, 32.69, 38713],
  ["DASH", "DASH", 67, 94.87, 121233, 92, 107.01, 122255],
  ["USDT", "BSC", 40, 103.56, 123686, 59, 78.02, 74833],
  ["BASE asset", "BASE", 28, 135.66, 153098, 31, 24.32, 25026],
  ["USDC", "BSC", 20, 127.89, 112301, 2, 2.82, 2368],
  ["BNB", "BSC", 39, 17.43, 16298, 40, 62.77, 60991],
  ["BCH", "BCH", 66, 39.63, 45573, 105, 28.24, 33603],
  ["SUI asset", "SUI", 26, 17.76, 25686, 64, 48.24, 63688],
  ["SUI", "SUI", 43, 29.18, 31801, 45, 19.36, 26382],
  ["WBTC", "ETH", 7, 43.64, 46848, 1, 1.03, 874],
  ["STRK", "STARKNET", 12, 2.92, 3021, 19, 40.73, 43183],
  ["PEPE", "ETH", 21, 18.67, 18736, 18, 17.99, 20641],
  ["ETH", "HOOD", 56, 27.44, 33029, 58, 8.63, 11431],
  ["ARB asset", "ARB", 30, 7.68, 11393, 58, 14.41, 19623],
  ["AVAX", "AVAX", 6, 16.77, 20998, 1, 0.2, 261],
  ["HOOD asset", "HOOD", 45, 9.85, 14006, 41, 6.49, 8371],
  ["ATOM", "GAIA", 5, 3.01, 3715, 22, 11.74, 14369],
  ["RUJI", "THOR", 8, 9.53, 11240, 0, 0, 0],
  ["USDC", "THOR", 4, 5.09, 6605, 1, 3.8, 5345, true],
  ["ALEO", "ALEO", 9, 3.14, 3523, 5, 2.19, 3307],
  ["QTC", "QTC", 1, 0.01, 9, 8, 3.72, 4612],
  ["APTOS asset", "APTOS", 20, 2.58, 3089, 6, 0.27, 317],
  ["PLASMA asset", "PLASMA", 10, 0.59, 666, 15, 1.86, 2506],
  ["APT", "APTOS", 8, 1.34, 2001, 7, 0.99, 1352],
  ["BTCB", "BSC", 4, 0.92, 742, 1, 0.4, 287],
  ["XPL", "PLASMA", 0, 0, 0, 1, 1.2, 1492],
  ["BUSD", "BSC", 0, 0, 0, 4, 0.98, 1318],
  ["USDT", "THOR", 0, 0, 0, 1, 0.8, 693, true],
  ["USDT", "AVAX", 0, 0, 0, 2, 0.54, 490],
  ["xDAI", "GNOSIS", 1, 0.22, 244, 1, 0.24, 255],
  ["ETH", "BSC", 1, 0.41, 563, 0, 0, 0],
  ["BERA", "BERA", 7, 0.05, 68, 2, 0.09, 103],
  ["MOVE", "MOVEMENT", 0, 0, 0, 2, 0.09, 103],
  ["MIDEN native coin", "MIDEN", 2, 0.6, 700, 1, 0.3, 350],
  ["BTC", "THOR", 0, 0, 0, 1, 0.01, 6, true],
];

/** A per-row spread, so windows do not scale every row alike. Deterministic: no clock, no RNG. */
function wobble(asset: string, chain: string): number {
  let h = 0;
  for (const c of `${asset}@${chain}`) h = (h * 31 + c.charCodeAt(0)) % 1009;
  return 0.75 + (h / 1009) * 0.5;
}

/** How a window's volume compares with ninety days'. */
function windowFactor(windowDays: number | null): number {
  if (windowDays === null) return 5.4;
  return windowDays <= 90 ? windowDays / 90 : 1 + ((windowDays - 90) / 275) * 2.6;
}

/** Rows the venue priced only in part: one swap per side carried no dollar figure. */
const PARTLY_PRICED = new Set(["DAI@ETH"]);

function side(
  n: number,
  zec: number,
  usd: number,
  factor: number,
  partlyPriced: boolean,
): CrossChainVolumeSide {
  const transfers = Math.round(n * factor);
  if (transfers === 0)
    return { transfers: 0, zecAmountZat: 0, usdAtSwap: 0, usdCoveredTransfers: 0 };
  return {
    transfers,
    zecAmountZat: Math.round(zec * factor * ZATS_PER_ZEC),
    usdAtSwap: Math.round(usd * factor * 100) / 100,
    usdCoveredTransfers: partlyPriced ? transfers - 1 : transfers,
  };
}

const DAY = 86_400;

export function getCrossChainTokens(windowDays: number | null = null): CrossChainTokenSummary {
  const base = windowFactor(windowDays);
  const rows: CrossChainTokenRow[] = [];
  for (const [asset, chain, inN, inZec, inUsd, outN, outZec, outUsd, wrapped] of NINETY_DAYS) {
    // Exactly the ninety days at 90D; elsewhere each row drifts a little from the scale.
    const factor = windowDays === 90 ? 1 : base * wobble(asset, chain);
    const row: CrossChainTokenRow = {
      chain,
      asset,
      synthetic: wrapped === true,
      in: side(inN, inZec, inUsd, factor, PARTLY_PRICED.has(`${asset}@${chain}`)),
      out: side(outN, outZec, outUsd, factor, PARTLY_PRICED.has(`${asset}@${chain}`)),
    };
    if (row.in.transfers + row.out.transfers > 0) rows.push(row);
  }
  rows.sort(
    (a, b) => b.in.zecAmountZat + b.out.zecAmountZat - (a.in.zecAmountZat + a.out.zecAmountZat),
  );
  const windowStart = protocolWindowStart(windowDays, TIP_TIME);
  return {
    windowDays,
    windowStart,
    rows,
    firstAt: windowStart ?? TIP_TIME - 1_150 * DAY,
    lastAt: TIP_TIME - 120,
  };
}
