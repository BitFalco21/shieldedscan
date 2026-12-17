import type { ReproducedRelease } from "@/domain";

export interface ReleaseSourceProps {
  release: ReproducedRelease;
}

const LINK = "text-green hover:underline";

/** Where the rebuilt code is, what its deployment changed, our record of it and how to repeat it. */
export function ReleaseSource({ release: r }: ReleaseSourceProps) {
  return (
    <li>
      The code is{" "}
      <a
        className={LINK}
        href={`${r.sourceUrl}/tree/${r.sourceCommit}`}
        rel="noreferrer"
        target="_blank"
      >
        {r.version} on GitHub
      </a>
      . {r.difference ? `${r.difference} ` : ""}
      <a className={LINK} href={r.evidenceUrl} rel="noreferrer" target="_blank">
        See our rebuild
      </a>
      , or{" "}
      <a
        className={LINK}
        href={`${r.sourceUrl}/blob/${r.sourceCommit}/AUDITING.md`}
        rel="noreferrer"
        target="_blank"
      >
        repeat it yourself
      </a>
      .
    </li>
  );
}
