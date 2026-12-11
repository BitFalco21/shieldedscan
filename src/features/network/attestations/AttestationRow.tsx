import { Badge, type BadgeTone } from "@/components/Badge";

export interface AttestationRowProps {
  label: string;
  badge: { label: string; tone: BadgeTone };
  /** What this check found. */
  text: string;
  /** What the row does not prove, shown whatever the status. */
  caveat?: string;
}

/** One of the card's three verdicts: its question, its status and one line of what it means. */
export function AttestationRow({ label, badge, text, caveat }: AttestationRowProps) {
  return (
    <div className="grid min-w-0 gap-1 border-t border-edge-faint py-3 first:border-t-0 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <div className="flex items-center gap-2 sm:block">
        <div className="microlabel">{label}</div>
        <Badge tone={badge.tone} className="sm:mt-1.5">
          {badge.label}
        </Badge>
      </div>
      <div className="min-w-0 text-sm">
        <p className="text-ink-bright">{text}</p>
        {caveat ? <p className="mt-1 text-ink-faint">{caveat}</p> : null}
      </div>
    </div>
  );
}
