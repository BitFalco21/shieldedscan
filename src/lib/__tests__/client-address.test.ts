import { afterEach, describe, expect, it, vi } from "vitest";
import { clientNetwork, connectionAddress, isBehindCloudflare } from "../client-address";

afterEach(() => vi.unstubAllGlobals());

describe("connectionAddress", () => {
  it("takes the platform's own value over anything the client sent", () => {
    vi.stubGlobal("Netlify", { context: { ip: "198.51.100.7" } });
    const headers = new Headers({
      "x-nf-client-connection-ip": "203.0.113.1",
      "x-forwarded-for": "203.0.113.2",
    });
    expect(connectionAddress(headers)).toBe("198.51.100.7");
  });

  it.each([{}, { context: null }, { context: {} }, { context: { ip: "" } }])(
    "reports none, and trusts no header, when the platform gives none: %j",
    (platform) => {
      vi.stubGlobal("Netlify", platform);
      expect(
        connectionAddress(new Headers({ "x-nf-client-connection-ip": "203.0.113.1" })),
      ).toBeNull();
    },
  );

  it("reads the header on other hosts", () => {
    expect(connectionAddress(new Headers({ "x-nf-client-connection-ip": " 203.0.113.1 " }))).toBe(
      "203.0.113.1",
    );
  });

  it("never reads x-forwarded-for, whose first hop is the client's to choose", () => {
    expect(connectionAddress(new Headers({ "x-forwarded-for": "203.0.113.2" }))).toBeNull();
  });
});

describe("clientNetwork", () => {
  it.each([
    ["203.0.113.9", "203.0.113.9"],
    ["::ffff:203.0.113.9", "203.0.113.9"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:0DB8:0001:0002:ffff::1", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
    ["unknown", "unknown"],
  ])("%s belongs to %s", (address, network) => expect(clientNetwork(address)).toBe(network));

  it("keeps neighbouring /64s apart", () => {
    expect(clientNetwork("2001:db8:1:2::1")).not.toBe(clientNetwork("2001:db8:1:3::1"));
  });
});

it("knows a request proxied by Cloudflare by its header", () => {
  expect(isBehindCloudflare(new Headers({ "cf-ray": "abc" }))).toBe(true);
  expect(isBehindCloudflare(new Headers())).toBe(false);
});
