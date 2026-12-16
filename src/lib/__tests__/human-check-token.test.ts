// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SOLVER } from "../human-check-script";
import { HumanCheckTokens, PASS_SECONDS, ROUNDS, ROUND_BITS } from "../human-check-token";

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
  it("works until it expires and not a second longer", async () => {
    const pass = await tokens.issuePass(HOME, NOW);
    expect((await tokens.readPass(pass, HOME, NOW)).valid).toBe(true);
    expect((await tokens.readPass(pass, HOME, NOW + PASS_SECONDS - 1)).valid).toBe(true);
    expect((await tokens.readPass(pass, HOME, NOW + PASS_SECONDS)).valid).toBe(false);
  });

  it("is refused from another network, after tampering, and under another secret", async () => {
    const pass = await tokens.issuePass(HOME, NOW);
    const [expiry, signature] = pass.split(".") as [string, string];
    const other = new HumanCheckTokens(`${SECRET}x`);
    expect((await tokens.readPass(pass, ELSEWHERE, NOW)).valid).toBe(false);
    expect((await tokens.readPass(`${Number(expiry) + 1}.${signature}`, HOME, NOW)).valid).toBe(
      false,
    );
    expect((await other.readPass(pass, HOME, NOW)).valid).toBe(false);
  });

  it("is not a challenge: one signature cannot stand in for the other", async () => {
    const challenge = await tokens.challenge(HOME, NOW);
    const asPass = Buffer.from(challenge, "hex").toString("base64url");
    const expiry = NOW + PASS_SECONDS;
    expect((await tokens.readPass(`${expiry}.${asPass}`, HOME, NOW)).valid).toBe(false);
  });

  it.each([undefined, "", ".", "1.2", `${NOW + 100}.${"!".repeat(43)}`, "a".repeat(5000)])(
    "refuses a malformed pass without throwing: %j",
    async (value) => {
      expect(await tokens.readPass(value, HOME, NOW)).toEqual({
        valid: false,
        refusedFresh: false,
      });
    },
  );

  it("tells a pass refused at once (the address changed) from one that simply aged", async () => {
    const pass = await tokens.issuePass(HOME, NOW);
    expect((await tokens.readPass(pass, ELSEWHERE, NOW + 5)).refusedFresh).toBe(true);
    expect((await tokens.readPass(pass, ELSEWHERE, NOW + 60)).refusedFresh).toBe(false);
    expect((await tokens.readPass(pass, HOME, NOW + PASS_SECONDS)).refusedFresh).toBe(false);
    expect((await tokens.readPass(pass, HOME, NOW + 5)).refusedFresh).toBe(false);
  });
});
