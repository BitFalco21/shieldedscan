import { render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import { AddressCheckResult } from "../AddressCheckResult";

type Check = Extract<ComponentProps<typeof AddressCheckResult>["check"], { kind: "unified" }>;
type Receivers = Check["receivers"];

const textFor = (receivers: Receivers): string =>
  render(
    <AddressCheckResult
      check={{ kind: "unified", address: "u1test", receivers }}
      example={false}
    />,
  ).container.textContent ?? "";

const orchard = { kind: "orchard" } as Receivers[number];
const sapling = { kind: "sapling", address: "zs1test" } as Receivers[number];
const transparent = { kind: "p2pkh", address: "t1test" } as Receivers[number];

describe("AddressCheckResult on a unified address", () => {
  it("promises that any ZEC lands shielded only when there is an Orchard receiver", () => {
    expect(textFor([orchard, sapling])).toContain("the ZEC lands shielded");
    for (const receivers of [[sapling], [sapling, transparent]]) {
      const text = textFor(receivers);
      expect(text).not.toContain("lands shielded");
      expect(text).not.toContain("receives privately");
      expect(text).toContain("only ZEC already in Sapling can pay its Sapling receiver");
    }
  });

  it("says what a transparent receiver is paid is public, when that is the only other way in", () => {
    expect(textFor([sapling, transparent])).toContain("transparent receiver is paid is public");
    expect(textFor([sapling])).not.toContain("is public");
  });
});
