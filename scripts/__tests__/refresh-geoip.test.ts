import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * The GeoIP loader, run for real against stand-ins for `curl` and `docker` that write down how they
 * were called. A command's arguments are readable by every process on the machine, so neither the
 * licence key nor the database password may be among them. And the ranges in use may only be dropped
 * once their replacements are whole.
 */

const KEY = "licence-key-value";
const PASSWORD = "p@ss/word";
/** Everything the script runs, so a `psql` installed on this machine is not picked up. */
const COMMANDS = ["bash", "cat", "dirname", "flock", "head", "mktemp", "python3", "rm", "sed"];

/** Writes an archive laid out as MaxMind's are, with two rows for each table. */
const ARCHIVE = `import sys, zipfile
path, edition = sys.argv[1:]
city = "network,geoname_id,latitude,longitude\\n"
asn = "network,autonomous_system_number,autonomous_system_organization\\n"
files = {
    "GeoLite2-City-CSV": {
        "City-Blocks-IPv4": city + "192.0.2.0/24,7,48.5,-2.25\\n",
        "City-Blocks-IPv6": city + "2001:db8::/32,,,\\n",
        "City-Locations-en": 'geoname_id,country_name,city_name\\n7,France,"Here, there"\\n8,,\\n',
    },
    "GeoLite2-ASN-CSV": {
        "ASN-Blocks-IPv4": asn + '192.0.2.0/24,64496,"Example, Inc."\\n',
        "ASN-Blocks-IPv6": asn + "2001:db8::/32,64496,Example\\n",
    },
}[edition]
with zipfile.ZipFile(path, "w") as z:
    for name, text in files.items():
        z.writestr(f"{edition}_20260101/GeoLite2-{name}.csv", text)
`;

/** What the kernel reports when something waits for the disk this much of the time. */
const pressure = (percent: number): string =>
  `some avg10=${percent}.00 avg60=0.00 avg300=0.00 total=1\n`;

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "geoip-test-"));
  for (const name of COMMANDS) {
    const path = execFileSync("bash", ["-c", `command -v ${name}`], { encoding: "utf8" }).trim();
    symlinkSync(path, join(dir, name));
  }
  const stub = (name: string, body: string): void => {
    const path = join(dir, name);
    writeFileSync(path, `#!${join(dir, "bash")}\necho "$*" >> "${dir}/${name}.args"\n${body}\n`);
    chmodSync(path, 0o755);
  };
  writeFileSync(join(dir, "archive.py"), ARCHIVE);
  writeFileSync(join(dir, "pressure"), pressure(0));
  stub(
    "curl",
    `config="$(cat)"
echo "$config" >> "${dir}/curl.stdin"
edition="$(echo "$* $config" | sed -E 's/.*(GeoLite2-[A-Za-z]+-CSV).*/\\1/' | head -1)"
python3 "${dir}/archive.py" "\${!#}" "$edition"`,
  );
  // Stands for psql: takes the rows it is sent, and answers a count with the live tables' size.
  stub(
    "docker",
    `echo "$PGHOST|$PGPORT|$PGUSER|$PGPASSWORD|$PGDATABASE" > "${dir}/docker.env"
case "$*" in
  *"$REFUSE"*) cat > /dev/null; exit 3 ;;
  *"COPY "*) cat >> "${dir}/copied" ;;
  *"SELECT bool_and"*) echo "$OWNS_TABLES" ;;
  *"SELECT count"*) echo "$LIVE_ROWS" ;;
esac`,
  );
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (env: Record<string, string>) =>
  spawnSync(join(dir, "bash"), ["scripts/refresh-geoip.sh"], {
    env: {
      PATH: dir,
      MAXMIND_LICENSE_KEY: KEY,
      LIVE_ROWS: "2",
      OWNS_TABLES: "t",
      GEOIP_REST_SECONDS: "0",
      GEOIP_PRESSURE_FILE: join(dir, "pressure"),
      REFUSE: "no step",
      ...env,
    } as unknown as NodeJS.ProcessEnv,
    encoding: "utf8",
  });
const wrote = (name: string): string => readFileSync(join(dir, name), "utf8");

const PG = { PGHOST: "pg", PGUSER: "crawler", PGPASSWORD: PASSWORD, PGDATABASE: "e" };
const DROPS_LIVE = "DROP TABLE net_geo_block,";

describe("refresh-geoip.sh", () => {
  it("keeps the licence key and the database password off every command line", () => {
    const done = run({
      DATABASE_URL: `postgres://crawler:${encodeURIComponent(PASSWORD)}@pg:5433/explorer`,
    });
    expect(done.stderr).toBe("");
    expect(done.status).toBe(0);
    for (const args of [wrote("curl.args"), wrote("docker.args")]) {
      expect(args).not.toContain(KEY);
      expect(args).not.toContain(PASSWORD);
      expect(args).not.toContain("postgres://");
    }
    // Both still arrive where they are needed.
    expect(wrote("curl.stdin").match(new RegExp(`license_key=${KEY}&`, "g"))).toHaveLength(2);
    expect(wrote("docker.env").trim()).toBe(`pg|5433|crawler|${PASSWORD}|explorer`);
  });

  it("passes the PG* variables through as they are", () => {
    const done = run(PG);
    expect(done.status).toBe(0);
    expect(wrote("docker.env").trim()).toBe(`pg||crawler|${PASSWORD}|e`);
  });

  it("sends every range and place, then swaps the tables last", () => {
    expect(run(PG).status).toBe(0);
    expect(wrote("copied").split("\n")).toEqual([
      "192.0.2.0/24,7,48.5,-2.25",
      "2001:db8::/32,,,",
      '7,France,"Here, there"',
      "8,,",
      '192.0.2.0/24,64496,"Example, Inc."',
      "2001:db8::/32,64496,Example",
      "",
    ]);
    const steps = wrote("docker.args").split("\n");
    const swap = steps.findIndex((s) => s.includes(DROPS_LIVE));
    expect(steps.findLastIndex((s) => s.includes("COPY"))).toBeLessThan(swap);
    expect(steps[swap]).toMatch(/BEGIN; SET LOCAL lock_timeout.*COMMIT/);
    // Counted under the lock, so the tables of another run are never taken for these.
    expect(steps[swap]).toMatch(
      /net_geo_block_next\) = 2 .*net_geo_location_next\) = 2 .*net_asn_block_next\) = 2.*DROP/,
    );
  });

  it.each([
    ["a load fails", { REFUSE: "COPY net_asn_block_next" }],
    ["the role does not own them", { OWNS_TABLES: "f" }],
    ["the archive is far smaller than what is live", { LIVE_ROWS: "3" }],
  ])("leaves the live tables alone when %s", (_, env) => {
    const done = run({ ...PG, ...env });
    expect(done.status).toBe(1);
    expect(done.stderr).toContain("the old ones stay");
    expect(wrote("docker.args")).not.toContain(DROPS_LIVE);
    // What was half loaded does not stay behind.
    expect(wrote("docker.args").trim().split("\n").at(-1)).toContain(
      "DROP TABLE IF EXISTS net_geo_block_next",
    );
  });

  it("gives up when the disk stays busy", () => {
    writeFileSync(join(dir, "busy"), pressure(90));
    const done = run({
      ...PG,
      GEOIP_PRESSURE_FILE: join(dir, "busy"),
      GEOIP_MAX_WAIT_SECONDS: "0",
    });
    expect(done.status).toBe(1);
    expect(done.stderr).toContain("the disk was busy");
    expect(wrote("docker.args")).not.toContain(DROPS_LIVE);
  });

  it("does not start beside another refresh", () => {
    const held = `exec 8< scripts/refresh-geoip.sh; flock 8; "${join(dir, "bash")}" scripts/refresh-geoip.sh`;
    const done = spawnSync("bash", ["-c", held], {
      env: { PATH: dir, MAXMIND_LICENSE_KEY: KEY, ...PG } as unknown as NodeJS.ProcessEnv,
      encoding: "utf8",
    });
    expect(done.status).toBe(1);
    expect(done.stderr).toContain("another refresh is running");
    expect(existsSync(join(dir, "curl.args"))).toBe(false);
  });

  it("stops rather than guess at a connection option it does not carry over", () => {
    const done = run({ DATABASE_URL: "postgres://u:p@pg/e?options=-csearch_path%3Dx" });
    expect(done.status).not.toBe(0);
    expect(done.stderr).toContain("only sslmode is supported");
  });
});
