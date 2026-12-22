import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * The GeoIP loader, run for real against stand-ins for `curl` and `docker` that write down how they
 * were called. A command's arguments are readable by every process on the machine, so neither the
 * licence key nor the database password may be among them.
 */

const KEY = "licence-key-value";
const PASSWORD = "p@ss/word";
/** Everything the script runs, so a `psql` installed on this machine is not picked up. */
const COMMANDS = ["bash", "cat", "find", "head", "mktemp", "python3", "rm", "sed"];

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
  // Answers with an archive laid out as MaxMind's are.
  stub(
    "curl",
    `config="$(cat)"
echo "$config" >> "${dir}/curl.stdin"
edition="$(echo "$* $config" | sed -E 's/.*(GeoLite2-[A-Za-z]+-CSV).*/\\1/' | head -1)"
python3 -c 'import sys, zipfile
zipfile.ZipFile(sys.argv[1], "w").writestr(sys.argv[2] + "_20260101/x.csv", "")' "\${!#}" "$edition"`,
  );
  stub("docker", `echo "$PGHOST|$PGPORT|$PGUSER|$PGPASSWORD|$PGDATABASE" > "${dir}/docker.env"`);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (env: Record<string, string>) =>
  spawnSync(join(dir, "bash"), ["scripts/refresh-geoip.sh"], {
    env: { PATH: dir, MAXMIND_LICENSE_KEY: KEY, ...env } as unknown as NodeJS.ProcessEnv,
    encoding: "utf8",
  });
const wrote = (name: string): string => readFileSync(join(dir, name), "utf8");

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
    const done = run({ PGHOST: "pg", PGUSER: "crawler", PGPASSWORD: PASSWORD, PGDATABASE: "e" });
    expect(done.status).toBe(0);
    expect(wrote("docker.env").trim()).toBe(`pg||crawler|${PASSWORD}|e`);
  });

  it("stops rather than guess at a connection option it does not carry over", () => {
    const done = run({ DATABASE_URL: "postgres://u:p@pg/e?options=-csearch_path%3Dx" });
    expect(done.status).not.toBe(0);
    expect(done.stderr).toContain("only sslmode is supported");
  });
});
