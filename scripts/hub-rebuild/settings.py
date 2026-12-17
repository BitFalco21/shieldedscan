"""Check the two inputs the hub's operator chooses: the settings file and the build manifest.

  settings.py arguments <deployed caution.hcl>              the assembly's arguments, one per line
  settings.py compare <assembled> <deployed caution.hcl>    fail unless only network rules differ
  settings.py manifest <json> <commit> <assembled caution.hcl>
                                                            fail unless it names what we compared

The manifest matters because the verifier takes the start command, the program path and the platform
sources from it, and the hub serves it unsigned. Operator text reaches a shell command only after
`arguments` matched it against a strict pattern.
"""

import json
import re
import sys

APP_URL = "https://git.caution.co/public/zeronym-hub"
# The parts of Caution's platform that go into the image. A new commit here needs a person to look at
# what changed, then an edit.
ENCLAVEOS_COMMIT = "9582e25239430070667fdd0a6b64d887f1c308df"
ENCLAVE_BUILDER_COMMIT = "dfed19e4ee342ec0d5234669310ac1e89411e353"
BOOTPROOF_COMMIT = "c832caac91bd60ff0c06b6f8e56d573954271572"

PATTERNS = {
    "ZIH_INDEXERS": r"[0-9]{1,3}(\.[0-9]{1,3}){3}:[0-9]{1,5}(,[0-9]{1,3}(\.[0-9]{1,3}){3}:[0-9]{1,5})*",
    "ZIH_INDEXER_TLS": r"[A-Za-z0-9.-]{1,253}",
    "ZIH_NETWORK": r"mainnet|testnet",
    "ZIH_HTTP_SUBMIT": r"true|false",
    "ZIH_LISTEN": r"[0-9.]+:[0-9]+",
}
MANIFEST_KEYS = {
    "version", "powered_by", "app_source", "enclave_source", "framework_source", "run_command",
    "enclaveos_commit", "bootproof_commit", "tls_await_app_address", "component_set",
}  # fmt: skip


def read(path):
    """The file without its comments, all white space made single."""
    text = open(path, encoding="utf-8").read()
    return re.sub(r"\s+", " ", re.sub(r"(?m)^\s*#.*$", "", text)).strip()


def environment(path):
    """The program's settings, each known by name and matching its pattern."""
    blocks = re.findall(r"\benv = \{([^}]*)\}", read(path))
    if len(blocks) != 1:
        sys.exit(f"{path}: expected one env block, found {len(blocks)}")
    pairs = re.findall(r'(\w+) = "([^"]*)"', blocks[0])
    if re.sub(r'\w+ = "[^"]*"', "", blocks[0]).strip():
        sys.exit(f"{path}: the env block holds something other than settings")
    values = dict(pairs)
    if len(values) != len(pairs) or values.keys() != PATTERNS.keys():
        sys.exit(f"{path}: unexpected settings {sorted(name for name, _ in pairs)}")
    for name, value in values.items():
        if not re.fullmatch(PATTERNS[name], value):
            sys.exit(f"{path}: {name} has an unexpected value")
    return values


def arguments(deployed):
    env = environment(deployed)
    print("--indexers", env["ZIH_INDEXERS"], sep="\n")
    print("--indexer-tls", env["ZIH_INDEXER_TLS"], sep="\n")
    print("--network", env["ZIH_NETWORK"], sep="\n")
    if env["ZIH_HTTP_SUBMIT"] == "true":
        print("--http-submit")


def compare(assembled, deployed):
    # Every field spelled out, so no other text can pass for a rule and escape the comparison.
    rule = r'egress \{ cidr_ipv4 = "[0-9./]+" port = [0-9]+ ip_protocol = "(?:tcp|udp)" \}'
    ours, theirs = read(assembled), read(deployed)
    ours_rules, their_rules = re.findall(rule, ours), re.findall(rule, theirs)
    if re.sub(rule, "", ours).split() != re.sub(rule, "", theirs).split():
        sys.exit("The settings differ in more than outgoing network rules.")
    print("Settings other than outgoing network rules: identical")
    for r in their_rules:
        if r not in ours_rules:
            print("Outgoing rule only in the deployed file:", r)
    for r in ours_rules:
        if r not in their_rules:
            print("Outgoing rule missing from the deployed file:", r)


def manifest(path, commit, assembled):
    found = json.load(open(path, encoding="utf-8"))
    found = found.get("manifest", found)
    env = environment(assembled)
    command = re.findall(r'\bcommand = "([^"]*)"', read(assembled))
    archive = "https://git.caution.co/public/{}/archive/{}.tar.gz"
    expected = {
        "app_source commit": (found["app_source"]["commit"], commit),
        "app_source urls": (found["app_source"]["urls"], [APP_URL]),
        "enclave_source urls": (
            found["enclave_source"]["urls"],
            [archive.format("enclaveos", ENCLAVEOS_COMMIT)],
        ),
        "enclave_source commit": (found["enclave_source"]["commit"], ENCLAVEOS_COMMIT),
        "enclaveos_commit": (found["enclaveos_commit"], ENCLAVEOS_COMMIT),
        "framework_source url": (
            found["framework_source"]["url"],
            archive.format("enclave-builder", ENCLAVE_BUILDER_COMMIT),
        ),
        "framework_source commit": (found["framework_source"]["commit"], ENCLAVE_BUILDER_COMMIT),
        "bootproof_commit": (found["bootproof_commit"], BOOTPROOF_COMMIT),
        "run_command": (
            found["run_command"],
            "\n".join([f"export {k}={v}" for k, v in sorted(env.items())] + command),
        ),
        "other fields": (sorted(found.keys() - MANIFEST_KEYS), []),
    }
    wrong = [name for name, (got, want) in expected.items() if got != want]
    if wrong:
        sys.exit(f"The manifest does not match what we compared: {', '.join(wrong)}")
    print("Manifest: the commit, platform sources and start command are the ones we compared")


if __name__ == "__main__":
    {"arguments": arguments, "compare": compare, "manifest": manifest}[sys.argv[1]](*sys.argv[2:])
