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

  it("shows one measurement, never three ticks", () => {
    const { container } = render(<AttestationsPage report={checked} />);
    expect(container.querySelectorAll("[data-pcr0]")).toHaveLength(1);
    expect(container.textContent).not.toMatch(/PCR1:|PCR2:/);
    expect(container.textContent).toMatch(/changed once since/);
  });

  it("names the connection's limit and the unsigned commit", () => {
    const { container } = render(<AttestationsPage report={checked} />);
    expect(container.textContent).toMatch(/proves our connection only/);
    expect(container.textContent).toMatch(/commit 717f684\. Nothing signs that claim/);
    expect(container.textContent).toMatch(/do not check this on each connection/);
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
        pcr0: null,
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
