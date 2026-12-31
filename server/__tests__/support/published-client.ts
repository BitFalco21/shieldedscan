import { API_GROUPS } from "@/api-catalogue";
import type { BlockRef } from "../../stream/events";
import type { Movement } from "../../stream/movements";

/** The JavaScript client `/api-docs` publishes for the WebSocket, run as it is written there. */

export const PUBLISHED = API_GROUPS.flatMap((g) => g.endpoints).find(
  (e) => e.id === "stream-websocket",
)!.stream!.client;

/** What it finds around it, in place of a browser's. */
export interface Surroundings {
  WebSocket: unknown;
  fetch: (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;
  setTimeout: (run: () => void, ms: number) => void;
  setInterval: (run: () => void, ms: number) => unknown;
  clearInterval: (timer: never) => void;
  console: { log: (...words: unknown[]) => void; error: (...words: unknown[]) => void };
}

export interface PublishedState {
  held: Map<
    string,
    { height: number; movements: (Pick<Movement, "txid"> & { address: string })[] }
  >;
  chain: BlockRef[];
  told: number;
  reads: Set<unknown>;
  pending: { txid: string }[] | null;
}

/** Starts it on a list of addresses, and gives a look at its variables. */
export function startPublished(addresses: string[], around: Surroundings): () => PublishedState {
  const text = PUBLISHED.replace(
    /^const WATCH = .+$/m,
    `const WATCH = ${JSON.stringify(addresses)};`,
  );
  const names = Object.keys(around);
  const program = new Function(
    ...names,
    `${text}\nreturn () => ({ held, chain, told, reads, pending });`,
  );
  return program(...Object.values(around)) as () => PublishedState;
}

/** One line for each movement held, to compare with the truth. */
export const linesHeld = ({ held }: PublishedState): string[] =>
  [...held]
    .flatMap(([hash, { height, movements }]) =>
      movements.map((m) => `${height} ${hash} ${m.address} ${m.txid}`),
    )
    .sort();
