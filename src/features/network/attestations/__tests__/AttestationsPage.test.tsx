import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { EnclaveAttestationReport } from "@/domain";
import { getEnclaveAttestations } from "@/fixtures";
import { AttestationsPage } from "../AttestationsPage";

const checked = getEnclaveAttestations();
const headline = (c: HTMLElement) => c.querySelector("[data-attestation-headline]")!;

describe("AttestationsPage", () => {
  it("says a real enclave whose code is not checked, never in the accent colour", () => {
    const { container } = render(<AttestationsPage report={checked} />);
    const h = headline(container);
    expect(h.getAttribute("data-attestation-headline")).toBe("enclave-verified");
    expect(h.textContent).toMatch(/code is not checked/);
    expect(h.className).not.toMatch(/text-green/);
    expect(screen.getByText("Code (release)")).toBeDefined();
    expect(container.textContent).toMatch(/not checked: we have not rebuilt/i);
  });

  it("shows good results a step back from the accent while the code is not checked", () => {
    const { container } = render(<AttestationsPage report={checked} />);
    const verified = screen.getByText("verified");
    const bound = screen.getByText("bound");
    for (const badge of [verified, bound]) {
      expect(badge.className).toMatch(/\btext-green-dim\b/);
      expect(badge.className).not.toMatch(/\btext-green(?!-)/);
    }
    expect(container.textContent).toMatch(/not checked: we have not rebuilt/i);
  });

  it("folds PCR1 into PCR0 only where this document shows them equal", () => {
    const { container } = render(<AttestationsPage report={checked} />);
    const names = () =>
      [...container.querySelectorAll("[data-pcr]")].map((e) => e.getAttribute("data-pcr"));
    expect(names()).toEqual(["PCR0 = PCR1", "PCR2"]);
    expect(container.textContent).toMatch(/PCR0–2 unchanged since .*changed once since/);
    const apart = {
      ...checked,
      measurement: {
        ...checked.measurement!,
        pcrs: { ...checked.measurement!.pcrs, pcr1: "ab".repeat(48) },
      },
    };
    const { container: c2 } = render(<AttestationsPage report={apart} />);
    expect([...c2.querySelectorAll("[data-pcr]")].map((e) => e.getAttribute("data-pcr"))).toEqual([
      "PCR0",
      "PCR1",
      "PCR2",
    ]);
  });

  it("names the connection's limit and the unsigned commit", () => {
    const { container } = render(<AttestationsPage report={checked} />);
    expect(container.textContent).toMatch(/proves our connection only/);
    expect(container.textContent).toMatch(/commit 717f684\. Nothing signs that claim/);
    expect(container.textContent).toMatch(/do not check this on each connection/);
  });

  it("re-judges a served copy against the reader's clock, so an old one reads stale", () => {
    // Fresh by the server's clock an hour ago; 61 minutes old by the wall clock after mount.
    const old = getEnclaveAttestations(Math.floor(Date.now() / 1000) - 3_600);
    const { container } = render(<AttestationsPage report={old} />);
    expect(headline(container).getAttribute("data-attestation-headline")).toBe("stale");
    expect(container.textContent).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
  });

  it("says when verified evidence could not be tied to our connection", () => {
    const unbound = {
      ...checked,
      latest: {
        ...checked.latest!,
        connection: { status: "not-checked" as const, reason: "no-peer-certificate" as const },
      },
    };
    const { container } = render(<AttestationsPage report={unbound} />);
    expect(headline(container).textContent).toMatch(/could not be tied to it/);
  });

  it("drops every green once the newest check is stale", () => {
    const stale = { ...checked, asOf: checked.latest!.checkedAt + 1_801 };
    const { container } = render(<AttestationsPage report={stale} />);
    expect(headline(container).getAttribute("data-attestation-headline")).toBe("stale");
    // The panel's title bar and the download link keep the site's green; no verdict does.
    expect(container.querySelector(".text-green:not(a):not(h2)")).toBeNull();
  });

  it("states a failed check by its reason", () => {
    const failed: EnclaveAttestationReport = {
      ...checked,
      latest: {
        ...checked.latest!,
        evidence: { status: "failed", reason: "nonce-mismatch" },
        connection: { status: "not-checked", reason: "evidence-not-verified" },
        pcrs: null,
      },
    };
    const { container } = render(<AttestationsPage report={failed} />);
    expect(headline(container).textContent).toMatch(/did not verify/);
    expect(container.textContent).toMatch(/may be a replay/);
  });

  it("says when nothing is checked, and shows no rows", () => {
    const off: EnclaveAttestationReport = {
      ...checked,
      endpoint: null,
      state: "off",
      latest: null,
      lastVerifiedAt: null,
      measurement: null,
    };
    const { container } = render(<AttestationsPage report={off} />);
    expect(headline(container).textContent).toBe("This deployment checks no enclave.");
    expect(screen.queryByText("Enclave evidence")).toBeNull();
  });
});
