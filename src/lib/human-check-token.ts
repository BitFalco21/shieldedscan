/**
 * The browser check's arithmetic: what is asked, whether an answer is right, and the pass given
 * for it. Nothing is stored anywhere: the challenge and the pass are both signatures the server
 * can recompute, so no list of visitors exists to keep, leak or clear.
 *
 * - challenge = HMAC(secret, network + hour). The same for one network all hour, so a second tab
 *   or a retry asks nothing new.
 * - answer = one nonce per round, each making SHA-256(challenge, round, nonce) start with
 *   `ROUND_BITS` zero bits. Several small rounds rather than one large one: the total is the same
 *   on average and far steadier, so an unlucky reader waits twice the usual time, not five times.
 * - pass = expiry + HMAC(secret, network + expiry). It works from that network only.
 */

export const ROUNDS = 8;
export const ROUND_BITS = 12;
export const PASS_SECONDS = 12 * 60 * 60;
const CHALLENGE_SECONDS = 60 * 60;
/** A pass refused this soon after it was given means the address changed, not that it aged. */
const FRESH_SECONDS = 30;

const ANSWER = new RegExp(`^\\d{1,10}(?:\\.\\d{1,10}){${ROUNDS - 1}}$`);
const PASS = /^(\d{10})\.([A-Za-z0-9_-]{43})$/;

const encoder = new TextEncoder();

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

export interface PassReading {
  valid: boolean;
  /** Not valid here, and claiming to be seconds old: the visitor's address is changing. */
  refusedFresh: boolean;
}

export class HumanCheckTokens {
  readonly #key: Promise<CryptoKey>;

  constructor(secret: string) {
    this.#key = crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
  }

  /** The puzzle for a network, as hex. `hoursAgo` reaches the one before. */
  async challenge(network: string, nowSeconds: number, hoursAgo = 0): Promise<string> {
    const hour = Math.floor(nowSeconds / CHALLENGE_SECONDS) - hoursAgo;
    return toHex(await this.#sign(`challenge\n${network}\n${hour}`));
  }

  /** Whether an answer solves this hour's puzzle, or the last hour's if it was asked then. */
  async isSolved(answer: string, network: string, nowSeconds: number): Promise<boolean> {
    if (!ANSWER.test(answer)) return false;
    const nonces = answer.split(".").map(Number);
    if (nonces.some((nonce) => nonce > 0xffffffff)) return false;
    for (const hoursAgo of [0, 1]) {
      if (await solves(await this.challenge(network, nowSeconds, hoursAgo), nonces)) return true;
    }
    return false;
  }

  async issuePass(network: string, nowSeconds: number): Promise<string> {
    const expiry = nowSeconds + PASS_SECONDS;
    return `${expiry}.${toBase64Url(await this.#sign(`pass\n${network}\n${expiry}`))}`;
  }

  async readPass(
    value: string | undefined,
    network: string,
    nowSeconds: number,
  ): Promise<PassReading> {
    const match = PASS.exec(value ?? "");
    if (!match) return { valid: false, refusedFresh: false };
    const expiry = Number(match[1]);
    // `verify` rather than a string comparison: the platform compares in constant time.
    const signed =
      expiry > nowSeconds &&
      (await crypto.subtle.verify(
        "HMAC",
        await this.#key,
        fromBase64Url(match[2]!),
        encoder.encode(`pass\n${network}\n${expiry}`),
      ));
    const age = nowSeconds - (expiry - PASS_SECONDS);
    return { valid: signed, refusedFresh: !signed && Math.abs(age) < FRESH_SECONDS };
  }

  async #sign(text: string): Promise<Uint8Array> {
    return new Uint8Array(await crypto.subtle.sign("HMAC", await this.#key, encoder.encode(text)));
  }
}

/** The hashed message is 40 bytes: the challenge, the round and the nonce, big-endian. */
async function solves(challenge: string, nonces: readonly number[]): Promise<boolean> {
  const message = new DataView(new ArrayBuffer(40));
  for (let i = 0; i < 8; i += 1) {
    message.setUint32(i * 4, parseInt(challenge.slice(i * 8, i * 8 + 8), 16));
  }
  for (const [round, nonce] of nonces.entries()) {
    message.setUint32(32, round);
    message.setUint32(36, nonce);
    const digest = new DataView(await crypto.subtle.digest("SHA-256", message));
    // The first wrong round ends it, so a made-up answer costs one hash per hour tried.
    if (digest.getUint32(0) >>> (32 - ROUND_BITS) !== 0) return false;
  }
  return true;
}
