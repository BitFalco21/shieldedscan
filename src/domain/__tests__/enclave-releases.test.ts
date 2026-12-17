import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REPRODUCED_RELEASES } from "../enclave-releases";

const RECORDS = "https://github.com/BitFalco21/shieldedscan/tree/main/";

describe("REPRODUCED_RELEASES", () => {
  it("holds exactly the measurement in the public record of each rebuild", () => {
    for (const release of REPRODUCED_RELEASES) {
      expect(release.evidenceUrl.startsWith(RECORDS), release.version).toBe(true);
      const folder = release.evidenceUrl.slice(RECORDS.length);
      const { pcr0, pcr1, pcr2 } = release.pcrs;
      expect(readFileSync(`${folder}/measurement.txt`, "utf8")).toBe(
        `${pcr0} PCR0\n${pcr1} PCR1\n${pcr2} PCR2\n`,
      );
    }
  });
});
