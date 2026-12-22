import { describe, expect, it } from "vitest";
import { GET as topology } from "../api/network/topology/route";
import { GET as pulse } from "../api/pulse/live/route";
import { GET as stats } from "../api/stats/route";
import { GET as supply } from "../api/supply/route";

/** The CDN keys on the query, so an endpoint without parameters answers only its plain URL. */
describe("endpoints that take no parameters", () => {
  it.each([
    ["/api/stats", stats],
    ["/api/supply", supply],
    ["/api/pulse/live", pulse],
    ["/api/network/topology", topology],
  ])(
    "%s sends a made-up query to its plain URL, uncached and before any read",
    async (path, get) => {
      const res = await get(new Request(`http://localhost${path}?x=1`));
      expect(res.status).toBe(308);
      expect(res.headers.get("location")).toBe(path);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect((await get(new Request(`http://localhost${path}`))).status).toBe(200);
    },
  );
});
