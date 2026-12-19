import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { PqInputSpend, Transaction } from "@/domain";
import { PostQuantumPanel } from "../PostQuantumPanel";

const LOCK = "ab".repeat(32);
const ADDR = "tu1exampleaddress";
const KEYS = ["11".repeat(40), "22".repeat(40), "33".repeat(40)];

function tx(over: Partial<Transaction> = {}): Transaction {
  return {
    txid: "00".repeat(32),
    blockHeight: 10,
    blockHash: null,
    timestamp: 0,
    isCoinbase: false,
    version: 7,
    sizeBytes: 15_895,
    lockTime: 0,
    expiryHeight: null,
    rawHex: null,
    feeZat: 20_000,
    bindingSigValid: null,
    transparentInputs: [{ address: ADDR, valueZat: 1_900_000, pqLock: LOCK }],
    transparentOutputs: [{ address: "t1x", valueZat: 1_880_000 }],
    sprout: null,
    sapling: null,
    orchard: null,
    ironwood: null,
    ...over,
  };
}

const multi: PqInputSpend = {
  inputIndex: 0,
  scriptBytes: 15_761,
  signatures: 2,
  policy: { required: 2, keys: KEYS },
  signed: [true, false, true],
  addressSpends: 4,
};

const text = () => document.body.textContent ?? "";

describe("PostQuantumPanel", () => {
  it("renders nothing for a transaction touching no post-quantum coin", () => {
    const { container } = render(
      <PostQuantumPanel tx={tx({ transparentInputs: [{ address: "t1y", valueZat: 5 }] })} />,
    );
    expect(container.textContent).toBe("");
  });

  it("says which way value moves", () => {
    render(<PostQuantumPanel tx={tx()} />);
    expect(text()).toMatch(/0\.019 \w+ comes out of post-quantum coins\./);
  });

  it("states who had to sign, who did, and no per-key count under k of n", () => {
    render(<PostQuantumPanel tx={tx({ pqSpends: [multi] })} />);
    expect(text()).toContain("2 of 3 keys");
    expect(text()).toContain("2 signatures");
    expect(screen.getAllByText("signed")).toHaveLength(2);
    expect(screen.getAllByText("did not sign")).toHaveLength(1);
    expect(text()).toContain("Each key has its own signing budget");
    expect(text()).not.toContain("at least");
    // How much of the transaction the spend data takes.
    expect(text()).toMatch(/Spend data:\s*15\.4 kB\s*of this transaction's\s*15\.5 kB\s*\(99%\)/);
    expect(
      screen.getAllByRole("link").some((a) => a.getAttribute("href") === `/address/${ADDR}`),
    ).toBe(true);
  });

  it("claims a floor for a single key, from the address's spends", () => {
    const single: PqInputSpend = {
      ...multi,
      scriptBytes: 7_858,
      signatures: 1,
      policy: { required: 1, keys: [KEYS[0]!] },
      signed: [true],
      addressSpends: 1,
    };
    render(<PostQuantumPanel tx={tx({ pqSpends: [single] })} />);
    expect(text()).toContain("1 key");
    expect(text()).toMatch(/This key has signed at least\s*1\s*time on chain/);
  });

  it("states no signing count for an unconfirmed spend or a zero count, and leaves no empty line", () => {
    const single: PqInputSpend = {
      ...multi,
      scriptBytes: 7_858,
      signatures: 1,
      policy: { required: 1, keys: [KEYS[0]!] },
      signed: [true],
      addressSpends: 1,
    };
    const { container, rerender } = render(
      <PostQuantumPanel tx={tx({ blockHeight: null, pqSpends: [single] })} />,
    );
    expect(text()).not.toContain("at least");
    rerender(<PostQuantumPanel tx={tx({ pqSpends: [{ ...single, addressSpends: 0 }] })} />);
    expect(text()).not.toContain("at least");
    const empty = [...container.querySelectorAll("p")].filter((p) => p.textContent === "");
    expect(empty).toHaveLength(0);
  });

  it("lists no keys for a script outside the standard forms", () => {
    const other: PqInputSpend = { ...multi, signatures: null, policy: null, signed: null };
    render(<PostQuantumPanel tx={tx({ pqSpends: [other] })} />);
    expect(text()).toContain("not a standard form");
    expect(text()).not.toMatch(/\d signatures?/);
    expect(screen.queryByText("signed")).toBeNull();
  });

  it("says when the details could not be read, and says nothing extra when they were not sent", () => {
    render(<PostQuantumPanel tx={tx({ pqSpends: null })} />);
    expect(text()).toContain("Spend details unavailable right now.");
    document.body.innerHTML = "";
    render(<PostQuantumPanel tx={tx()} />);
    expect(text()).not.toContain("unavailable");
    expect(text()).not.toContain("Spend data");
  });

  it("names a coinbase paying post-quantum coins, and a spend paying into them", () => {
    render(
      <PostQuantumPanel
        tx={tx({
          isCoinbase: true,
          transparentInputs: [],
          transparentOutputs: [{ address: ADDR, valueZat: 125_000_000, pqLock: LOCK }],
        })}
      />,
    );
    expect(text()).toMatch(/1\.25 \w+ of the block reward is paid into post-quantum coins\./);
    document.body.innerHTML = "";
    render(
      <PostQuantumPanel
        tx={tx({ transparentOutputs: [{ address: ADDR, valueZat: 1_000, pqLock: LOCK }] })}
      />,
    );
    expect(text()).toMatch(/spent from post-quantum coins, .* paid into post-quantum coins\./);
  });
});
