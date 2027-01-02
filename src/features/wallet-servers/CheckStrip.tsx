import { ChartHover } from "@/components/ChartHover";
import type { WalletServerState } from "@/domain";
import { DAY_SECONDS } from "@/domain/time";
import { checkSlots } from "./check-slots";
import { STATE_BADGE, dayText, slotText } from "./wallet-server-text";

export interface CheckStripProps {
  /** Whose checks, for a screen reader. */
  host: string;
  /** Its state in each check of the last day; null where it was not asked. */
  day: readonly (WalletServerState | null)[];
  /** When those checks began. */
  checks: readonly number[];
  /** The right end of the strip, a day after its left one. */
  asOf: number;
}

/** Ten units an hour: a missing check leaves its hour empty. */
const WIDTH = 240;
const BAR_WIDTH = 7;
const HEIGHT = 16;

/** Height as well as colour, so that the states stay apart without telling colours apart. */
const BAR: Record<WalletServerState, { h: number; className: string }> = {
  complete: { h: 11, className: "fill-green-dim" },
  behind: { h: 7, className: "fill-ink-dim" },
  stuck: { h: 5, className: "fill-warn" },
  warning: { h: 16, className: "fill-warn" },
  checking: { h: 7, className: "fill-ink-faint" },
  no_answer: { h: 2, className: "fill-ink-faint" },
};

/** One bar for each check of the last day, at its time. Pointing at one says when it was and what it found. */
export function CheckStrip({ host, day, checks, asOf }: CheckStripProps) {
  const x = (at: number) =>
    Math.max(0, ((at - (asOf - DAY_SECONDS)) / DAY_SECONDS) * (WIDTH - BAR_WIDTH));
  const slots = checkSlots(day, checks, asOf);
  return (
    <ChartHover
      label={`Checks of ${host}: use the arrow keys to read them one by one`}
      labels={slots.map(slotText)}
      positions={slots.map(({ at }) => (x(at) + BAR_WIDTH / 2) / WIDTH)}
      rows={[
        {
          name: "Result",
          values: slots.map(({ state }) => (state === null ? "none" : STATE_BADGE[state].label)),
        },
      ]}
      below
    >
      {/* The strip is low: the space around it answers a finger too. */}
      <div className="-my-2 py-2">
        <svg
          role="img"
          aria-label={`Last 24 hours: ${dayText(day)}`}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="block h-4 w-full"
        >
          {checks.map((at, i) => {
            const state = day[i] ?? null;
            return state === null ? null : (
              <rect
                key={at}
                x={x(at)}
                y={HEIGHT - BAR[state].h}
                width={BAR_WIDTH}
                height={BAR[state].h}
                className={BAR[state].className}
              />
            );
          })}
        </svg>
      </div>
    </ChartHover>
  );
}
