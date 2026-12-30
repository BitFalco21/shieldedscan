"use client";

import { AGENT_HOST_NAME, agentModelNames } from "@/lib/agent";
import { DATA_FLOW_ID } from "./ZenoDisclosures";

/** Opens "what leaves this site when you ask", which holds the full account, and takes focus there. */
function showDataFlow() {
  const details = document.getElementById(DATA_FLOW_ID);
  if (!(details instanceof HTMLDetailsElement)) return;
  details.open = true;
  details.scrollIntoView({ block: "nearest" });
  details.querySelector("summary")?.focus({ preventScroll: true });
}

export interface ZenoPrivacyProps {
  /** `card` says it in a sentence; `pill` is the phone bar's short form during a conversation. */
  variant: "card" | "pill";
  className?: string;
}

/**
 * Where Zeno thinks: a model sealed in a hardware enclave. A privacy claim about the host in use, so
 * it changes with the host.
 *
 * "Built so" rather than "nobody can": the guarantee is the host's hardware and attestation, and
 * this site can check the attestation but not audit the host.
 */
export function ZenoPrivacy({ variant, className = "" }: ZenoPrivacyProps) {
  if (variant === "pill") {
    return (
      <button
        type="button"
        onClick={showDataFlow}
        aria-label="Private AI: how your question is protected"
        className={`flex min-h-11 cursor-pointer items-center gap-1.5 text-[11px] text-ink-dim hover:text-green ${className}`}
      >
        <SealedChip size={16} />
        private AI
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={showDataFlow}
      title="See what leaves this site when you ask"
      className={`group block w-full cursor-pointer rounded border border-edge bg-green-wash px-3 py-2.5 text-left hover:border-edge-strong ${className}`}
    >
      <span className="flex items-center gap-2 text-[13px] font-bold text-ink-bright">
        <SealedChip size={20} />
        Private AI
      </span>
      <span className="mt-1 block text-xs leading-relaxed text-ink-dim group-hover:text-ink">
        {agentModelNames()}, sealed in a TEE at {AGENT_HOST_NAME}. Built so neither{" "}
        {AGENT_HOST_NAME} nor the model&rsquo;s maker can read your question. We relay it and keep
        no copy.
      </span>
    </button>
  );
}

/** A processor with a padlock on its die: the model runs inside locked hardware. */
function SealedChip({ size }: { size: number }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0 text-green"
    >
      <path d="M6.5 4.5h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2z" />
      <path d="M9 4.5V2M15 4.5V2M9 22v-2.5M15 22v-2.5M4.5 9H2M4.5 15H2M22 9h-2.5M22 15h-2.5" />
      <path d="M9 11.5h6v4.5H9zM10.2 11.5v-1.7a1.8 1.8 0 0 1 3.6 0v1.7" />
    </svg>
  );
}
