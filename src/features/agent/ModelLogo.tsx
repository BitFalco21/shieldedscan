import type { AgentModelId } from "@/domain";

export interface ModelLogoProps {
  model: AgentModelId;
  className?: string;
}

/** The maker's own mark, served from this site. Decorative: the model's name is always beside it. */
export function ModelLogo({ model, className = "h-4 w-4" }: ModelLogoProps) {
  return (
    // A committed 64 px file: next/image would add a loader round trip for a few kilobytes.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/brand/models/${model}.png`}
      alt=""
      aria-hidden
      width={16}
      height={16}
      className={`shrink-0 object-contain ${className}`}
    />
  );
}
