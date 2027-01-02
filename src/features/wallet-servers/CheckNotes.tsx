import { Panel } from "@/components/Panel";

interface Note {
  term: string;
  text: string;
}

const CHECKED: readonly Note[] = [
  {
    term: "Contents",
    text: "Every shielded transaction is there, and what a wallet reads of it is the same as in our own node.",
  },
  {
    term: "Order",
    text: "Blocks and notes come in the chain's order, with the note counts a wallet starts from. We tried what goes wrong without them on the Rust wallet library (zcash_client_backend 0.26.0) on 1 January 2027.",
  },
  {
    term: "Warning",
    text: "Two separate answers, then a later check, must show the same fault. One in a block stays here for a day.",
  },
  {
    term: "Not compared",
    text: "Fees and the transparent parts of transactions.",
  },
];

const NOT_PROVEN: readonly Note[] = [
  {
    term: "Other wallets",
    text: "That a server sends you what it sent us. This is its answer to one request.",
  },
  {
    term: "The past",
    text: "Servers do not sign their answers, so that one sent this is our word.",
  },
  {
    term: "Privacy",
    text: "Whether it keeps a record of who asks. It sees your IP address, unless you use Tor.",
  },
  {
    term: "Our own bias",
    text: "We run no wallet server, and no operator pays to be listed.",
  },
];

/** The two halves of an honest result: what it covers, and what it cannot. */
export function CheckNotes() {
  return (
    <div className="mt-4 grid gap-4 md:grid-cols-2">
      <Notes title="What we check" notes={CHECKED} />
      <Notes title="What we cannot prove" notes={NOT_PROVEN} />
    </div>
  );
}

function Notes({ title, notes }: { title: string; notes: readonly Note[] }) {
  return (
    <Panel title={title}>
      <dl className="text-sm">
        {notes.map(({ term, text }) => (
          <div
            key={term}
            className="grid gap-x-4 border-t border-edge-faint py-2.5 first:border-t-0 first:pt-0 last:pb-0 sm:grid-cols-[7.5rem_minmax(0,1fr)]"
          >
            <dt className="text-ink-bright">{term}</dt>
            <dd className="text-ink-dim">{text}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
