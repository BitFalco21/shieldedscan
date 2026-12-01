import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { nodeSoftwareBySlug, type NodeSoftware } from "@/domain";
import { fixtureDataSource } from "@/data/fixture-source";
import { CountryFlag } from "@/components/CountryFlag";
import { HostingMark } from "@/components/HostingMark";
import { hostingProviderOf } from "@/components/hosting-providers";
import { ClientSoftwarePage } from "../software/ClientSoftwarePage";
import { summariseVersions } from "../software/client-format";

/**
 * The per-client node pages from the fixtures (real figures of 30 November 2026): every section
 * renders, the countdown only for Zakura, zcashd says its blocks cannot be attributed, each read
 * degrades on its own, and the words the review ruled out never appear.
 */

const zakura = nodeSoftwareBySlug("zakura") as NodeSoftware;
const zebra = nodeSoftwareBySlug("zebra") as NodeSoftware;
const zcashd = nodeSoftwareBySlug("zcashd") as NodeSoftware;
const marks = await fixtureDataSource.getBlockMarks();
const peers = await fixtureDataSource.getPeerSoftware();
const profile = (s: NodeSoftware) => fixtureDataSource.getNodeSoftwareProfile(s.client);

describe("the Zakura page", async () => {
  const p = await profile(zakura);

  it("leads with the share of blocks built on it and the nodes about to stop", () => {
    const { container } = render(
      <ClientSoftwarePage software={zakura} profile={p} marks={marks} peers={peers} />,
    );
    const text = container.textContent ?? "";
    expect(text).toContain("Blocks built on Zakura");
    expect(text).toMatch(/35 of its 106 listening nodes/);
    expect(text).toContain("stop by block 3,643,309");
    expect(text).toContain("Zakura is a fork of Zebra.");
  });

  it("counts every node once in the countdown and lists what cannot be read", () => {
    const { container } = render(
      <ClientSoftwarePage software={zakura} profile={p} marks={marks} peers={peers} />,
    );
    expect(screen.getByRole("heading", { name: /upgrade countdown/i })).toBeTruthy();
    const figures = [...container.querySelectorAll(".countdown-figure")].map((e) =>
      e.textContent?.replace(/\D/g, ""),
    );
    expect(figures).toEqual(["5", "35", "56"]);
    expect(container.textContent).toContain("not readable");
    expect(container.textContent).toContain("own build");
    expect(container.textContent).toMatch(/est\./);
  });

  it("counts from the read instant, not 'today', and footnotes only the rows that need it", () => {
    const { container } = render(
      <ClientSoftwarePage software={zakura} profile={p} marks={marks} peers={peers} />,
    );
    const text = container.textContent ?? "";
    expect(text).toContain("read 30 Nov 22:05 UTC");
    expect(text).not.toMatch(/\btoday\b/);
    expect(text).toMatch(/after the read/);
    expect(text).toContain("1.9.0-rc2 stops before 1.9.0");
    expect(text).toContain("1.0.0 has no tag in our table");
    const plain = render(
      <ClientSoftwarePage
        software={zakura}
        profile={{ ...p, releases: p.releases.filter((r) => r.version === "1.9.0") }}
        marks={marks}
        peers={peers}
      />,
    );
    expect(plain.container.textContent).not.toMatch(/no tag in our table|own build \(/);
  });

  it("keeps a pool id this build does not know, so the rows still sum to the total", () => {
    const withNew = {
      ...marks,
      pools: [
        ...marks.pools,
        { pool: "newpool" as never, blocks: 3, zakura: 3, zebra: 0, none: 0 },
      ],
    };
    render(<ClientSoftwarePage software={zakura} profile={p} marks={withNew} peers={peers} />);
    expect(screen.getByText("newpool")).toBeTruthy();
  });

  it("names pools by reviewed address only, with the shielded and unattributed rows apart", () => {
    render(<ClientSoftwarePage software={zakura} profile={p} marks={marks} peers={peers} />);
    expect(screen.getAllByText("ViaBTC").length).toBeGreaterThan(0);
    expect(screen.getByText("Shielded coinbase")).toBeTruthy();
    expect(screen.getByText("Unattributed")).toBeTruthy();
    expect(screen.queryByText("Sluicey")).toBeNull();
    expect(screen.getByText(/a pool can strip it/)).toBeTruthy();
  });

  it("draws a flag per country and a provider mark per known network, never a guessed one", () => {
    const { container } = render(
      <ClientSoftwarePage software={zakura} profile={p} marks={marks} peers={peers} />,
    );
    expect(container.querySelector('img[data-flag="us"]')?.getAttribute("src")).toBe(
      "/flags/us.svg",
    );
    expect(container.querySelector('[data-host-mark="ovh"]')).not.toBeNull();
    expect(container.textContent).toContain("GeoIP of a server, not where its operator lives.");
  });

  it("states our node's view as one node's, never in the crawl counts", () => {
    const { container } = render(
      <ClientSoftwarePage software={zakura} profile={p} marks={marks} peers={peers} />,
    );
    expect(container.textContent).toContain("One node's view, never added to the counts above.");
    expect(container.textContent).toMatch(/on releases stopping by 3,643,309/);
  });

  it("uses none of the words the review ruled out, and no inline style", () => {
    const { container } = render(
      <ClientSoftwarePage software={zakura} profile={p} marks={marks} peers={peers} />,
    );
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/\bproduced\b/i);
    expect(text).not.toMatch(/reliab/i);
    expect(text).not.toMatch(/diversity/i);
    expect(container.innerHTML).not.toMatch(/\sstyle=/);
    expect(container.innerHTML).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
  });
});

describe("the Zebra and zcashd pages", async () => {
  const pz = await profile(zebra);
  const pc = await profile(zcashd);

  it("have no countdown: neither client writes a stop height", () => {
    for (const [software, p] of [
      [zebra, pz],
      [zcashd, pc],
    ] as const) {
      const { container, unmount } = render(
        <ClientSoftwarePage software={software} profile={p} marks={marks} peers={peers} />,
      );
      expect(container.textContent).not.toMatch(/upgrade countdown/i);
      expect(container.querySelector(".countdown-figure")).toBeNull();
      unmount();
    }
  });

  it("Zebra leads with its blocks and its newest release seen", () => {
    const { container } = render(
      <ClientSoftwarePage software={zebra} profile={pz} marks={marks} peers={peers} />,
    );
    expect(container.textContent).toContain("Blocks built on Zebra");
    expect(container.textContent).toMatch(/run 7\.1\.0, the newest release seen/);
    expect(container.textContent).not.toContain("fork of Zebra");
  });

  it("zcashd says its blocks cannot be attributed, and shows the network's split anyway", () => {
    const { container } = render(
      <ClientSoftwarePage software={zcashd} profile={pc} marks={marks} peers={peers} />,
    );
    expect(container.textContent).toContain("no block can be attributed to it");
    expect(container.textContent).not.toContain("Blocks built on zcashd:");
    expect(screen.getAllByText("ViaBTC").length).toBeGreaterThan(0);
  });
});

describe("each read degrades on its own", async () => {
  const p = await profile(zakura);

  it("a failed crawl read costs the node sections and keeps the block ones", () => {
    const { container } = render(
      <ClientSoftwarePage software={zakura} profile={null} marks={marks} peers={peers} />,
    );
    expect(container.textContent).toContain("The crawl record for Zakura could not be read");
    expect(container.querySelector(".countdown-figure")).toBeNull();
    expect(screen.getAllByText("ViaBTC").length).toBeGreaterThan(0);
  });

  it("a failed block read costs the block sections and the countdown, never a fabricated share", () => {
    const { container } = render(
      <ClientSoftwarePage software={zakura} profile={p} marks={null} peers={peers} />,
    );
    const text = container.textContent ?? "";
    expect(text).toContain("The last week's blocks could not be read");
    expect(text).toContain("could not be read");
    expect(text).not.toContain("Blocks built on Zakura:");
    expect(container.querySelector(".countdown-figure")).toBeNull();
    expect(text).toContain("unavailable");
  });

  it("our node unread says so; reporting no software draws no panel, never a zero", () => {
    const unread = render(
      <ClientSoftwarePage software={zakura} profile={p} marks={marks} peers={null} />,
    );
    expect(unread.container.textContent).toContain("Our node could not be read just now.");
    unread.unmount();
    const silent = render(
      <ClientSoftwarePage
        software={zakura}
        profile={p}
        marks={marks}
        peers={{ basis: "ours", count: 449, reported: 0, releases: [], asOf: 1 }}
      />,
    );
    expect(silent.container.textContent).not.toMatch(/seen from our node/i);
  });
});

describe("icons", () => {
  it("maps a provider by its registered name and never guesses", () => {
    expect(hostingProviderOf("OVH SAS")).toBe("ovh");
    expect(hostingProviderOf("AMAZON-02")).toBe("amazonwebservices");
    expect(hostingProviderOf("Google LLC")).toBe("googlecloud");
    expect(hostingProviderOf("GOOGLE-CLOUD-PLATFORM")).toBe("googlecloud");
    expect(hostingProviderOf("The Constant Company, LLC")).toBe("vultr");
    expect(hostingProviderOf("Google Fiber Inc.")).toBeNull();
    expect(hostingProviderOf("Microsoft Corporation")).toBeNull();
    expect(hostingProviderOf(null)).toBeNull();
  });

  it("draws a neutral mark and an empty flag box where nothing maps", () => {
    const { container } = render(
      <>
        <HostingMark org="Some Small ISP" />
        <CountryFlag country="Atlantis" />
        <CountryFlag country={null} />
        <CountryFlag country="The Netherlands" />
      </>,
    );
    expect(container.querySelector('[data-host-mark="none"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-flag="none"]')).toHaveLength(2);
    expect(container.querySelector('img[data-flag="nl"]')).not.toBeNull();
  });

  it("folds a release line with several releases and keeps pre-releases whole", () => {
    expect(summariseVersions(["1.9.0-rc2", "1.8.9", "1.8.7", "1.7.0"])).toBe(
      "1.9.0-rc2, 1.8.x, 1.7.0",
    );
  });
});
