import { pqBalanceSteps, type QuantumChainAnalytics } from "@/domain/quantum-chain";

/**
 * /quantum's chain sections for fixture builds, shaped like the mainnet read of 19 December 2026
 * two days after NU8. The key split adds up to the pool to the zatoshi, as a stored read must.
 */

const NU8_HEIGHT = 3_685_000;
const NU8_TIME = 1_797_478_390; // 2026-12-17 03:33 UTC
const HEIGHT = 3_693_877;
const TIME = 1_797_700_007; // 2026-12-19 17:06 UTC
const POOL = 1_210_576_055_817_809;
const KEY_ON_CHAIN = 672_302_713_871_580;
const NEVER_SPENT = 538_181_599_335_285;
const POST_QUANTUM = 12_893_680_801;
const OTHER = POOL - KEY_ON_CHAIN - NEVER_SPENT - POST_QUANTUM;

/** Net post-quantum change per hour after NU8, in zatoshis. */
const DELTAS: readonly [number, number][] = [
  [0, 249_908_578],
  [3, 31_843_000],
  [7, -39_599_983],
  [10, 999_015_566],
  [12, -53_593_898],
  [20, 14_455_898],
  [24, 2_500_479_811],
  [36, 832_715_600],
  [44, 3_018_887_552],
  [48, 813_377_608],
  [52, 3_338_271_419],
  [56, 1_368_436_467],
  [60, -180_516_817],
];

export function getQuantumChainAnalytics(): QuantumChainAnalytics {
  const startHour = Math.floor(NU8_TIME / 3_600) * 3_600;
  const steps = pqBalanceSteps(
    DELTAS.map(([h, deltaZat]) => ({ hour: startHour + h * 3_600, deltaZat })),
    NU8_TIME,
    TIME,
  );
  return {
    keyStatus: {
      height: HEIGHT,
      timestamp: TIME,
      transparentPoolZat: POOL,
      keyOnChain: { zat: KEY_ON_CHAIN, addresses: 286_760 },
      neverSpent: { zat: NEVER_SPENT, addresses: 575_946 },
      otherScripts: { zat: OTHER, addresses: null },
      postQuantum: { zat: POST_QUANTUM, addresses: 58 },
    },
    keyShareHistory: [
      {
        day: "2026-12-18",
        height: 3_690_420,
        keyOnChainZat: 672_196_884_102_330,
        transparentPoolZat: 1_210_571_502_998_210,
      },
      { day: "2026-12-19", height: HEIGHT, keyOnChainZat: KEY_ON_CHAIN, transparentPoolZat: POOL },
    ],
    postQuantum: {
      height: HEIGHT,
      timestamp: TIME,
      balanceZat: POST_QUANTUM,
      fundedAddresses: 58,
      spends: 242,
      nu8Height: NU8_HEIGHT,
      nu8Timestamp: NU8_TIME,
      ...steps,
    },
    spendCost: {
      fromHeight: NU8_HEIGHT,
      toHeight: HEIGHT,
      window: "since-nu8",
      postQuantum: { spends: 40, medianBytes: 8_034, medianFeeZat: 10_000 },
      legacy: { spends: 4_131, medianBytes: 240, medianFeeZat: 10_000 },
      transactions: 21_014,
      postQuantumTransactions: 356,
      bytes: 75_599_897,
      postQuantumBytes: 3_893_540,
      computedAt: TIME,
    },
  };
}
