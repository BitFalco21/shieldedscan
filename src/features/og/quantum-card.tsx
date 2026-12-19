import type { CSSProperties } from "react";
import { OG } from "./og-tokens";
import { CARD_CHROME, OG_CARD_SIZE } from "./card-chrome";
import type { QuantumCardFacts } from "./quantum-card-facts";

export const QUANTUM_CARD_SIZE = OG_CARD_SIZE;

/**
 * The /quantum card's styles. satori takes flexbox only; every element holding more than one
 * child declares a `display`. Colours are literal hex from `og-tokens`, neutral inks only: green
 * is the shielded signal and none of these figures is shielded.
 */
const S: Record<string, CSSProperties> = {
  top: { display: "flex", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 20, letterSpacing: 3, color: OG.greenDim },
  stamp: { fontSize: 20, letterSpacing: 2, color: OG.inkFaint },
  body: { display: "flex", flexDirection: "column" },
  share: { fontSize: 116, lineHeight: 1, color: OG.inkBright },
  sentence: { marginTop: 18, fontSize: 30, lineHeight: 1.35, color: OG.ink, maxWidth: 960 },
  bar: { display: "flex", marginTop: 24, height: 18 },
  bottom: { display: "flex", justifyContent: "space-between", alignItems: "flex-end" },
  figures: { display: "flex" },
  figure: { display: "flex", flexDirection: "column", marginRight: 48 },
  label: { fontSize: 16, letterSpacing: 2, color: OG.inkFaint },
  value: { marginTop: 6, fontSize: 30, color: OG.inkBright },
  window: { marginTop: 6, fontSize: 14, letterSpacing: 1, color: OG.inkFaint },
  host: { fontSize: 22, color: OG.green },
};

export interface QuantumCardProps {
  facts: QuantumCardFacts;
}

/** The /quantum share card, as a satori tree. It prints `facts` and decides nothing. */
export function QuantumCard({ facts }: QuantumCardProps) {
  // Widths come from the read, so they are built here rather than inline in the tree.
  const onChain: CSSProperties = { width: `${facts.keyOnChainPct}%`, background: OG.ink };
  const rest: CSSProperties = {
    width: `${facts.restPct}%`,
    marginLeft: 3,
    background: OG.inkFaint,
  };
  return (
    <div style={CARD_CHROME.card}>
      <div style={CARD_CHROME.frame} />
      <div style={S.top}>
        <div style={S.title}>QUANTUM READINESS</div>
        <div style={S.stamp}>{facts.stamp}</div>
      </div>

      <div style={S.body}>
        <div style={S.share}>{facts.share}</div>
        <div style={S.sentence}>
          of transparent ZEC, at least, sits at addresses whose public key is already on chain.
        </div>
        <div style={S.bar}>
          <div style={onChain} />
          <div style={rest} />
        </div>
      </div>

      <div style={S.bottom}>
        <div style={S.figures}>
          <div style={S.figure}>
            <div style={S.label}>IN POST-QUANTUM COINS</div>
            <div style={S.value}>{facts.postQuantum}</div>
          </div>
          {facts.spend === null ? null : (
            <div style={S.figure}>
              <div style={S.label}>A POST-QUANTUM SPEND</div>
              <div style={S.value}>{facts.spend.multiple}</div>
              <div style={S.window}>{facts.spend.window}</div>
            </div>
          )}
        </div>
        <div style={S.host}>{facts.host}</div>
      </div>
    </div>
  );
}
