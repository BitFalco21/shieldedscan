import { describe, expect, it } from "vitest";
import { bytesToHex, hexToBytes } from "../encoding/hex";
import { PQ_SIGNATURE_BYTES, pqBodyPolicy, pqCommitment, readPqInputScript } from "../pq-spend";

/** ZIP 273's worked example: the single-key body of the reference fixture key, and its lock. */
const ZIP_BODY =
  "28c7dafd90b356690c2fc2e5f89bbe5174172acde07a43fca7707acc43382bdc05806b20424cc28f12ba";
const ZIP_LOCK = "17dd8d3d7131697cd5ed50ee385fa59086385a1ae1297a4c4f90edd7b0608ac2";

/** The 2-of-3 body testnet transaction 8990a0f1… revealed, and the lock its coin carried. */
const TWO_OF_THREE =
  "285d2c996ba3becf7d349d1bcfead1dac875d653d31790d09e85c95f38f835c95d88e2c05687f23eb2ba" +
  "28bfa67a22b4dc307f2b0bb41541acba140973d2c715bb8587bf19ea8e1275ba092ea58498173849e7bc" +
  "28d06f536f075060cb46364ed07dcde8890df7622064bbe3de3af6670fbafbe5f5cd9f400c21ceb3f1bc529c";
const TWO_OF_THREE_LOCK = "db749830eec58a6734965ca1dee232e9342ad26813fbe7b77ca9d261f95d39eb";

/** A push of `data`, in the shortest encoding. */
function push(data: Uint8Array): string {
  const n = data.length;
  const prefix =
    n === 0
      ? "00"
      : n <= 0x4b
        ? n.toString(16).padStart(2, "0")
        : n <= 0xff
          ? `4c${n.toString(16).padStart(2, "0")}`
          : `4d${(n & 0xff).toString(16).padStart(2, "0")}${(n >> 8).toString(16).padStart(2, "0")}`;
  return n === 0 ? prefix : prefix + bytesToHex(data);
}

const SIG = new Uint8Array(PQ_SIGNATURE_BYTES).fill(7);
const EMPTY = new Uint8Array(0);

describe("pqCommitment", () => {
  it("reproduces ZIP 273's worked example", () => {
    expect(pqCommitment(hexToBytes(ZIP_BODY))).toBe(ZIP_LOCK);
  });

  it("matches the lock testnet's 2-of-3 coin carried", () => {
    expect(pqCommitment(hexToBytes(TWO_OF_THREE))).toBe(TWO_OF_THREE_LOCK);
  });
});

describe("pqBodyPolicy", () => {
  it("reads the single-key body", () => {
    expect(pqBodyPolicy(hexToBytes(ZIP_BODY))).toEqual({
      required: 1,
      keys: [ZIP_BODY.slice(2, -2)],
    });
  });

  it("reads a 2-of-3 threshold, keys in body order", () => {
    const policy = pqBodyPolicy(hexToBytes(TWO_OF_THREE));
    expect(policy?.required).toBe(2);
    expect(policy?.keys).toHaveLength(3);
    expect(policy?.keys[0]).toBe(TWO_OF_THREE.slice(2, 82));
  });

  it("reads a count started at zero, and an at-least threshold", () => {
    const keys = [ZIP_BODY.slice(2, -2), TWO_OF_THREE.slice(2, 82)];
    const add = (k: string) => `28${k}bc`;
    const fromZero = hexToBytes("00" + keys.map(add).join("") + "529c");
    expect(pqBodyPolicy(fromZero)).toEqual({ required: 2, keys });
    const atLeast = hexToBytes(TWO_OF_THREE.slice(0, -2) + "a2");
    expect(pqBodyPolicy(atLeast)?.required).toBe(2);
    // A zero count with no keys added, or a zero threshold, is no policy.
    expect(pqBodyPolicy(hexToBytes("00" + add(keys[0]!)))).toBeNull();
    expect(pqBodyPolicy(hexToBytes(TWO_OF_THREE.slice(0, -4) + "009c"))).toBeNull();
  });

  it("reads a threshold above 16 as a pushed number", () => {
    const keys = Array.from({ length: 20 }, (_, i) => i.toString(16).padStart(2, "0").repeat(40));
    const body =
      `28${keys[0]}ba` +
      keys
        .slice(1)
        .map((k) => `28${k}bc`)
        .join("");
    expect(pqBodyPolicy(hexToBytes(body + "01139c"))?.required).toBe(19);
    // Seventeen pushed as two bytes is not minimal; 0x80 is negative.
    expect(pqBodyPolicy(hexToBytes(body + "0211009c"))).toBeNull();
    expect(pqBodyPolicy(hexToBytes(body + "01809c"))).toBeNull();
    // Five must be OP_5, not a push.
    expect(pqBodyPolicy(hexToBytes(body + "01059c"))).toBeNull();
  });

  it("refuses anything else: a key with no check, a threshold above the key count, a trailer", () => {
    expect(pqBodyPolicy(hexToBytes(ZIP_BODY.slice(0, -2)))).toBeNull();
    expect(pqBodyPolicy(hexToBytes(TWO_OF_THREE.slice(0, -4) + "549c"))).toBeNull();
    expect(pqBodyPolicy(hexToBytes(ZIP_BODY + "b1"))).toBeNull();
    // A threshold over one key repeated is not read as two keys.
    const dup = ZIP_BODY + ZIP_BODY.slice(0, -2) + "bc529c";
    expect(pqBodyPolicy(hexToBytes(dup))).toBeNull();
  });
});

describe("readPqInputScript", () => {
  it("reads a single-key spend: 7,858 bytes, one signature", () => {
    const script = push(SIG) + push(hexToBytes(ZIP_BODY));
    expect(readPqInputScript(script, ZIP_LOCK)).toEqual({
      scriptBytes: 7_858,
      signatures: 1,
      policy: { required: 1, keys: [ZIP_BODY.slice(2, -2)] },
      signed: [true],
    });
  });

  it("maps a 2-of-3 spend's arguments to keys in reverse order", () => {
    // Testnet 8990a0f1…: signature, empty, signature, then the body. 15,761 bytes, as ZIP 273 says.
    const script = push(SIG) + push(EMPTY) + push(SIG) + push(hexToBytes(TWO_OF_THREE));
    const read = readPqInputScript(script, TWO_OF_THREE_LOCK);
    expect(read?.scriptBytes).toBe(15_761);
    expect(read?.signatures).toBe(2);
    expect(read?.policy?.required).toBe(2);
    expect(read?.signed).toEqual([true, false, true]);
    // The first key's argument is the last one pushed.
    const lastEmpty = push(EMPTY) + push(SIG) + push(SIG) + push(hexToBytes(TWO_OF_THREE));
    expect(readPqInputScript(lastEmpty, TWO_OF_THREE_LOCK)?.signed).toEqual([true, true, false]);
  });

  it("reports nothing when the body does not hash to the coin's lock", () => {
    const script = push(SIG) + push(hexToBytes(ZIP_BODY));
    expect(readPqInputScript(script, TWO_OF_THREE_LOCK)).toBeNull();
  });

  it("reports nothing for a script that is not all pushes, or is cut short", () => {
    expect(readPqInputScript("ba", ZIP_LOCK)).toBeNull();
    expect(readPqInputScript("4d841e00", ZIP_LOCK)).toBeNull();
    expect(readPqInputScript("zz", ZIP_LOCK)).toBeNull();
    expect(readPqInputScript("", ZIP_LOCK)).toBeNull();
  });

  it("states only the size for a body outside the templates", () => {
    // An argument of a signature's size is not a signature unless the body checks it.
    const body = hexToBytes("75" + ZIP_BODY);
    const script = push(SIG) + push(SIG) + push(body);
    expect(readPqInputScript(script, pqCommitment(body))).toEqual({
      scriptBytes: 15_674,
      signatures: null,
      policy: null,
      signed: null,
    });
  });

  it("reads a small-number push as an argument, as an IF-branch selector is written", () => {
    // OP_1 (0x51) and OP_1NEGATE (0x4f) push one value each: a script that uses them is still
    // all pushes, and must pair with its input rather than be dropped.
    const body = hexToBytes("63" + ZIP_BODY + "68");
    const script = push(SIG) + "51" + "4f" + push(body);
    expect(readPqInputScript(script, pqCommitment(body))).toEqual({
      scriptBytes: 7_815 + 2 + 1 + body.length,
      signatures: null,
      policy: null,
      signed: null,
    });
  });

  it("states only the size when the arguments do not fit the template", () => {
    const script = push(SIG) + push(SIG) + push(hexToBytes(ZIP_BODY));
    const read = readPqInputScript(script, ZIP_LOCK);
    expect(read?.signatures).toBeNull();
    expect(read?.policy).toBeNull();
    expect(read?.signed).toBeNull();
  });
});

describe("the fixture chain's post-quantum keys", () => {
  it("are the keys their locks commit to", async () => {
    const { PQ_KEY, PQ_LOCK, PQ_MULTI_KEYS, PQ_MULTI_LOCK } = await import("@/fixtures/ids");
    expect(pqCommitment(hexToBytes(`28${PQ_KEY}ba`))).toBe(PQ_LOCK);
    expect(PQ_MULTI_LOCK).toBe(TWO_OF_THREE_LOCK);
    expect(pqBodyPolicy(hexToBytes(TWO_OF_THREE))?.keys).toEqual(PQ_MULTI_KEYS);
  });

  it("encode to the addresses the fixture chain names", async () => {
    const { ADDR_PQ, ADDR_PQ_MULTI, PQ_LOCK, PQ_MULTI_LOCK } = await import("@/fixtures/ids");
    const { postQuantumAddress } = await import("../unified");
    expect(postQuantumAddress(PQ_LOCK, "mainnet")).toBe(ADDR_PQ);
    expect(postQuantumAddress(PQ_MULTI_LOCK, "mainnet")).toBe(ADDR_PQ_MULTI);
  });
});
