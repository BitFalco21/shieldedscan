import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * What the images are built on. A tag can be moved to different contents; a digest cannot, so every
 * base image names one, and Dependabot is what proposes the next.
 */

const DIRS = ["server", "selfhost"];
const FILES = DIRS.flatMap((dir) =>
  readdirSync(dir)
    .filter((name) => name.startsWith("Dockerfile"))
    .map((name) => join(dir, name)),
);

const bases = FILES.flatMap((file) =>
  [...readFileSync(file, "utf8").matchAll(/^FROM (\S+)/gm)].map((m) => ({ file, image: m[1]! })),
);

describe("the Dockerfiles", () => {
  it("name every base image by digest, the same one wherever a tag is used", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(8);
    const digests = new Map<string, string>();
    for (const { file, image } of bases) {
      const [, tag, digest] = /^([\w./-]+:[\w.-]+)@(sha256:[0-9a-f]{64})$/.exec(image) ?? [];
      expect(digest, `${file}: ${image}`).toBeDefined();
      expect(digests.get(tag!) ?? digest, `${file}: ${image}`).toBe(digest);
      digests.set(tag!, digest!);
    }
  });

  it("build, and run, one Caddy version", () => {
    const caddy = readFileSync("server/Dockerfile.caddy", "utf8");
    const version = /^RUN xcaddy build v([\d.]+) --with \S+@[0-9a-f]{40}$/m.exec(caddy)?.[1];
    expect(version).toBeDefined();
    expect([...caddy.matchAll(/^FROM caddy:([\d.]+)/gm)].map((m) => m[1])).toEqual([
      version,
      version,
    ]);
  });

  it("are all watched for updates", () => {
    const dependabot = readFileSync(".github/dependabot.yml", "utf8");
    const docker = dependabot.split("- package-ecosystem:").find((b) => b.startsWith(" docker"));
    expect(docker).toContain(`directories: [${DIRS.map((d) => `/${d}`).join(", ")}]`);
  });
});
