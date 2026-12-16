// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SOLVER } from "../human-check-script";
import {
  HumanCheckTokens,
  MAX_REPLACEMENTS,
  PASS_SECONDS,
  REPLACEMENT_SECONDS,
  ROUNDS,
  ROUND_BITS,
  keepsMoving,
} from "../human-check-token";

const SECRET = "unit-test-only-".repeat(3);
const HOME = "203.0.113.5";
const ELSEWHERE = "203.0.113.6";
/** Ten seconds into an hour, so "an hour later" and "two hours later" are unambiguous. */
const NOW = 500_000 * 3600 + 10;

const tokens = new HumanCheckTokens(SECRET);

/** The page's own solver, run as the page runs it. */
const solve = new Function(`${SOLVER}; return solve;`)() as (
  challenge: string,
  onRound: (done: number) => void,
) => Promise<string>;

const answerFor = async (network: string, now = NOW) =>
  solve(await tokens.challenge(network, now), () => {});

describe("the puzzle", () => {
  it("the page's SHA-256 agrees with a reference one, and reports each round", async () => {
    const challenge = await tokens.challenge(HOME, NOW);
    const rounds: number[] = [];
    const nonces = (await solve(challenge, (n) => rounds.push(n))).split(".").map(Number);
    expect(rounds).toEqual(Array.from({ length: ROUNDS }, (_, i) => i + 1));
    expect(nonces).toHaveLength(ROUNDS);
    for (const [round, nonce] of nonces.entries()) {
      const message = Buffer.alloc(40);
      message.write(challenge, "hex");
      message.writeUInt32BE(round, 32);
      message.writeUInt32BE(nonce, 36);
      const first = createHash("sha256").update(message).digest().readUInt32BE(0);
      expect(Math.clz32(first)).toBeGreaterThanOrEqual(ROUND_BITS);
    }
  });

  it("accepts the answer to this hour's puzzle and to the last hour's, not an older one", async () => {
    const answer = await answerFor(HOME);
    expect(await tokens.isSolved(answer, HOME, NOW)).toBe(true);
    expect(await tokens.isSolved(answer, HOME, NOW + 3600)).toBe(true);
    expect(await tokens.isSolved(answer, HOME, NOW + 7200)).toBe(false);
    // A puzzle from the future is nobody's.
    expect(await tokens.isSolved(answer, HOME, NOW - 3600)).toBe(false);
  });

  it("is a different puzzle for another network and under another secret", async () => {
    const answer = await answerFor(HOME);
    expect(await tokens.isSolved(answer, ELSEWHERE, NOW)).toBe(false);
    expect(await new HumanCheckTokens(`${SECRET}x`).isSolved(answer, HOME, NOW)).toBe(false);
  });

  it("checks every round, not only the first", async () => {
    const nonces = (await answerFor(HOME)).split(".").map(Number);
    for (let round = 0; round < ROUNDS; round += 1) {
      const wrong = nonces.map((nonce, i) => (i === round ? nonce + 1 : nonce)).join(".");
      expect(await tokens.isSolved(wrong, HOME, NOW), `round ${round}`).toBe(false);
    }
  });

  it("asks for every round: the right start of an answer is not one", async () => {
    const nonces = (await answerFor(HOME)).split(".");
    expect(await tokens.isSolved(nonces[0]!, HOME, NOW)).toBe(false);
    expect(await tokens.isSolved(nonces.slice(0, -1).join("."), HOME, NOW)).toBe(false);
  });

  it.each([
    "",
    "0",
    "confirm",
    "1.2.3.4.5.6.7",
    "1.2.3.4.5.6.7.8.9",
    "1.2.3.4.5.6.7.-8",
    "1.2.3.4.5.6.7.8\n",
    "9999999999.2.3.4.5.6.7.8",
  ])("refuses a malformed answer: %j", async (answer) => {
    expect(await tokens.isSolved(answer, HOME, NOW)).toBe(false);
  });

  it("never wraps a nonce past 32 bits onto a right one", async () => {
    const [first, ...rest] = (await answerFor(HOME)).split(".").map(Number);
    const wrapped = [first! + 2 ** 32, ...rest].join(".");
    expect(await tokens.isSolved(wrapped, HOME, NOW)).toBe(false);
  });
});

describe("the pass", () => {
  const read = (pass: string | undefined, network = HOME, now = NOW) =>
    tokens.readPass(pass, network, now);

  it("works until it expires and not a second longer", async () => {
    const pass = await tokens.issuePass(HOME, NOW);
    expect((await read(pass)).state).toBe("valid");
    expect((await read(pass, HOME, NOW + PASS_SECONDS - 1)).state).toBe("valid");
    expect((await read(pass, HOME, NOW + PASS_SECONDS)).state).toBe("refused");
  });

  it("is refused from another network, after tampering, and under another secret", async () => {
    const pass = await tokens.issuePass(HOME, NOW);
    const [expiry, ...rest] = pass.split(".") as [string, string];
    expect((await read(pass, ELSEWHERE)).state).toBe("refused");
    expect((await read([Number(expiry) + 1, ...rest].join("."))).state).toBe("refused");
    const other = new HumanCheckTokens(`${SECRET}x`);
    expect((await other.readPass(pass, HOME, NOW)).state).toBe("refused");
  });

  it("is not a challenge: one signature cannot stand in for the other", async () => {
    const asPass = Buffer.from(await tokens.challenge(HOME, NOW), "hex").toString("base64url");
    expect((await read(`${NOW + PASS_SECONDS}.${asPass}.0.${NOW}`)).state).toBe("refused");
  });

  it.each([undefined, "", ".", "1.2", `${NOW}.${"!".repeat(43)}.0.${NOW}`, "a".repeat(5000)])(
    "takes a malformed pass for none: %j",
    async (value) => expect((await read(value)).state).toBe("none"),
  );

  /** One visitor whose network is different on every request. */
  async function wander(steps: number, secondsApart: number) {
    let pass = await tokens.issuePass("198.51.100.0", NOW);
    let now = NOW;
    for (let i = 1; i <= steps; i += 1) {
      now += secondsApart;
      const refused = await read(pass, `198.51.100.${i}`, now);
      if (keepsMoving(refused)) return i;
      pass = await tokens.issuePass(`198.51.100.${i}`, now, refused);
    }
    return null;
  }

  it("is replaced on its own three times in two minutes, then no more", async () => {
    expect(MAX_REPLACEMENTS).toBe(3);
    expect(await wander(10, 5)).toBe(4);
    // Two minutes hold the whole count, not the gap between two changes.
    expect(await wander(10, 25)).toBe(4);
    expect(await wander(10, 60)).toBeNull();
  });

  it("starts counting again once the two minutes are over, or after a steady visit", async () => {
    let pass = await tokens.issuePass("a", NOW);
    for (const network of ["b", "c", "d"]) {
      pass = await tokens.issuePass(network, NOW, await read(pass, network));
    }
    expect(keepsMoving(await read(pass, "e"))).toBe(true);
    expect(keepsMoving(await read(pass, "e", NOW + REPLACEMENT_SECONDS))).toBe(false);
    const steady = await tokens.issuePass("d", NOW, await read(pass, "d"));
    expect(keepsMoving(await read(steady, "e"))).toBe(false);
  });

  it("ignores a count from the future", async () => {
    const [expiry, signature] = (await tokens.issuePass(HOME, NOW)).split(".");
    const pass = `${expiry}.${signature}.9.${NOW + 3600}`;
    expect(keepsMoving(await read(pass, ELSEWHERE))).toBe(false);
  });
});
