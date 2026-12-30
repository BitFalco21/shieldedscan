import { RouterHTTPClient } from "tinfoil";
import { HostSilent, untilAborted } from "./abort";

/**
 * The connection to Tinfoil, opened only to a proven enclave.
 *
 * The library fetches the router's hardware-signed attestation, checks it against the published
 * code, and pins the connection to the key the enclave attested; the router checks each model's
 * enclave the same way. A plain HTTPS request would reach the same address without any of that, so
 * nothing here falls back to one: a proof that fails means the question is not sent.
 */

/** What the agent needs of the library's client. */
export interface AttestedConnection {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** The proven machine's bare origin: the API lives under `/v1` of it. */
  baseURL: string;
}

export class AttestedHost {
  readonly #open: () => Promise<AttestedConnection>;
  #current: Promise<AttestedConnection> | null = null;

  constructor(open: () => Promise<AttestedConnection> = () => RouterHTTPClient.create()) {
    this.#open = open;
  }

  /** Open ahead of the first question, which would otherwise wait for the proof. */
  warm(): void {
    this.#connect().catch(() => {});
  }

  /** POST to `path` under the host's `/v1`, over the verified connection. */
  async post(path: string, init: RequestInit & { signal: AbortSignal }): Promise<Response> {
    const opening = this.#connect();
    // A machine that hangs refuses nothing, so nothing throws: the caller gives up on it, before the
    // answer starts or halfway through. Kept, it would swallow every later question too.
    init.signal.addEventListener(
      "abort",
      () => {
        if (init.signal.reason instanceof HostSilent) this.#drop(opening);
      },
      { once: true },
    );
    const connection = await untilAborted(opening, init.signal);
    if (connection === undefined) throw init.signal.reason;
    try {
      return await connection.fetch(new URL(`/v1${path}`, connection.baseURL).href, {
        ...init,
        method: "POST",
      });
    } catch (error) {
      if (!init.signal.aborted) this.#drop(opening);
      throw error;
    }
  }

  #connect(): Promise<AttestedConnection> {
    if (this.#current !== null) return this.#current;
    const opening = this.#open();
    this.#current = opening;
    opening.catch(() => this.#drop(opening));
    return opening;
  }

  /**
   * The next call opens and verifies afresh. The old connection is not closed: other answers may
   * still be arriving over it.
   */
  #drop(opening: Promise<AttestedConnection>): void {
    if (this.#current === opening) this.#current = null;
  }
}
