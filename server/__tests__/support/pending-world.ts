import type { TransparentSide } from "../../mempool-transparent";
import type { ChainBlock } from "../../stream/events";
import type { HeldRead, Owned } from "../../stream/payments";
import type { FakeIndex, Server } from "./watching-wallet";
import { T } from "./watching-wallet";

/**
 * Our node, its recorder and the index behind it, each a step after the other, as the stream finds them:
 * a transaction is pending, mined, undone, dropped or back while any of the three has yet to notice.
 */

interface NodeBlock {
  hash: string;
  txids: string[];
}

interface Row {
  firstSeen: number;
  goneAt: number | null;
  goneTip: number | null;
}

const FIRST_HEIGHT = 100;

export class PendingWorld {
  now = T;
  /** Every transaction there ever was. */
  readonly txs = new Map<string, TransparentSide>();
  readonly mempool = new Set<string>();
  chain: NodeBlock[] = [];
  #made = 0;

  watching = true;
  readonly rows = new Map<string, Row>();
  readonly stored = new Set<string>();
  lastPollAt = T;

  readonly #receivedAt = new Map<string, number>();
  readonly #blocks = new Map<string, NodeBlock>();

  constructor(readonly index: FakeIndex) {}

  // ------------------------------------------------------------------ the node

  get tip(): number {
    return FIRST_HEIGHT + this.chain.length - 1;
  }

  send(spends: TransparentSide["spends"], pays: TransparentSide["pays"]): string {
    const txid = `t${(this.#made += 1)}`;
    this.txs.set(txid, { spends, pays });
    this.mempool.add(txid);
    return txid;
  }

  /** A block of these pending transactions, each after the ones it spends from. */
  mine(txids: string[]): void {
    const taken = new Set<string>();
    const take = (txid: string) => {
      if (!this.mempool.has(txid) || taken.has(txid)) return;
      for (const [parent] of this.txs.get(txid)!.spends) take(parent);
      taken.add(txid);
    };
    txids.forEach(take);
    for (const txid of taken) this.mempool.delete(txid);
    // As long as a real hash: a `watch` may continue from no other.
    const hash = (this.#made += 1).toString(16).padStart(64, "0");
    const block = { hash, txids: [...taken] };
    this.chain.push(block);
    this.#blocks.set(block.hash, block);
  }

  /** The newest blocks leave the chain, and what they held is pending again. */
  undo(count: number): void {
    for (const { txids } of this.chain.splice(-count)) for (const t of txids) this.mempool.add(t);
  }

  /** It expires, and with it whatever spends from it. */
  drop(txid: string): void {
    if (!this.mempool.delete(txid)) return;
    for (const child of [...this.mempool]) {
      if (this.txs.get(child)!.spends.some(([parent]) => parent === txid)) this.drop(child);
    }
  }

  // -------------------------------------------------------------- the recorder

  /** One pass: the listing, whatever happens meanwhile, then the tip. */
  poll(meanwhile: () => void = () => undefined): void {
    if (!this.watching) return;
    const at = this.now;
    const listed = new Set(this.mempool);
    meanwhile();
    for (const [txid, row] of this.rows) {
      if (listed.has(txid) || row.goneAt !== null) continue;
      Object.assign(row, { goneAt: at, goneTip: this.tip });
    }
    for (const txid of listed) {
      const row = this.rows.get(txid);
      if (row === undefined) this.rows.set(txid, { firstSeen: at, goneAt: null, goneTip: null });
      else Object.assign(row, { goneAt: null, goneTip: null });
    }
    this.lastPollAt = at;
  }

  /** The bodies of what is held. */
  storeBodies(most = Infinity): void {
    let left = most;
    for (const [txid, { goneAt }] of this.rows) {
      if (goneAt !== null || this.stored.has(txid) || (left -= 1) < 0) continue;
      if (this.mempool.has(txid)) this.stored.add(txid);
    }
  }

  // -------------------------------------------------------------- the follower

  /** Goes back to where the node's chain and ours part, then takes at most this many blocks of its. */
  follow(most = Infinity): void {
    const { chain } = this.index;
    while (chain.length > 0 && this.chain[chain.length - 1]?.hash !== chain.at(-1)!.hash)
      chain.pop();
    for (let i = 0; i < most && chain.length < this.chain.length; i += 1) {
      const { hash, txids } = this.chain[chain.length]!;
      const movements = txids.flatMap((txid) => this.movementsOf(txid));
      const parent = chain.at(-1);
      const block: ChainBlock = {
        height: FIRST_HEIGHT + chain.length,
        hash,
        prevHash: parent?.hash ?? "genesis",
        timestamp: T,
        txCount: txids.length,
      };
      chain.push(block);
      this.index.movements.set(hash, { movements, unresolvedInputs: 0 });
      this.#receivedAt.set(hash, this.now);
    }
  }

  movementsOf(txid: string) {
    const { spends, pays } = this.txs.get(txid)!;
    const sums = new Map<string, { receivedZat: number; sentZat: number }>();
    const add = (to: string | null, side: "receivedZat" | "sentZat", zat: number) => {
      if (to === null) return;
      const sum = sums.get(to) ?? { receivedZat: 0, sentZat: 0 };
      sum[side] += zat;
      sums.set(to, sum);
    };
    for (const [, to, zat] of pays) add(to, "receivedZat", zat);
    for (const [parent, output] of spends) {
      const [, to, zat] = this.txs.get(parent)!.pays.find(([n]) => n === output)!;
      add(to, "sentZat", zat);
    }
    return [...sums].map(([key, sum]) => ({ key, txid, coinbase: false, ...sum }));
  }

  #minedIn(txid: string): ChainBlock | undefined {
    return this.index.chain.find((b) => this.#blocks.get(b.hash)!.txids.includes(txid));
  }

  // ----------------------------------------------------- the stream's own reads

  held(): HeldRead {
    const rows = [...this.rows].flatMap(([txid, { firstSeen, goneAt, goneTip }]) => {
      const stored = this.stored.has(txid);
      if (goneAt !== null && !stored) return [];
      const goneBlock = this.index.chain.find((b) => b.height === goneTip! + 1);
      return [
        {
          txid,
          firstSeen,
          goneAt,
          stored,
          minedHeight: this.#minedIn(txid)?.height ?? null,
          minedHash: this.#minedIn(txid)?.hash ?? null,
          goneBlockAt: goneBlock === undefined ? null : this.#receivedAt.get(goneBlock.hash)!,
        },
      ];
    });
    const { lastPollAt } = this;
    return { span: { id: 1, startedAt: T, lastPollAt, closedAt: null, polls: 1 }, rows };
  }

  owners(outputs: TransparentSide["spends"]): (Owned | null)[] {
    return outputs.map(([txid, output]) => {
      if (this.#minedIn(txid) === undefined) return null;
      const [, to, zat] = this.txs.get(txid)!.pays.find(([n]) => n === output)!;
      return { to, zat };
    });
  }

  /** One round of the service's loop, cut short after so many statements. */
  readPayments({ payments, clients }: Server, statements = Infinity): void {
    payments.onRead(this.held(), this.now);
    for (let i = 0; i < statements && !payments.roundOver; i += 1) {
      for (const txid of payments.toLoad(2)) payments.onLoaded(txid, this.txs.get(txid)!);
      const asked = payments.toResolve(2);
      if (asked !== null) payments.onResolved(asked, this.owners(asked.outputs));
    }
    payments.roundDone(payments.roundOver, this.now);
    clients.sendAll();
  }
}
