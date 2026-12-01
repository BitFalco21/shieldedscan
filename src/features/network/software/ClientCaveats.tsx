/**
 * How to read the page, in three lines: what a crawler can count, what a version is, and what a
 * coinbase mark is. Takes no props.
 */
export function ClientCaveats() {
  return (
    <section
      aria-label="How to read this page"
      className="grid gap-2 border-t border-edge-faint pt-4 text-xs leading-relaxed text-ink-faint sm:grid-cols-3"
    >
      <p>
        <b className="font-normal text-ink-dim">Listening nodes only.</b> A node that accepts no
        inbound connection is invisible to any crawler, so every count is a lower bound.
      </p>
      <p>
        <b className="font-normal text-ink-dim">Self-reported.</b> The version comes from each
        node&apos;s handshake; nothing verifies it.
      </p>
      <p>
        <b className="font-normal text-ink-dim">The mark is the coinbase&apos;s word.</b> It names
        the software that built the block template, and a pool can add or strip it.
      </p>
    </section>
  );
}
