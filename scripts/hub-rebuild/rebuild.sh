#!/usr/bin/env bash
# Rebuild the zero-indexer hub's enclave image from public source and compare it with the live hub.
# docs/hub-rebuilds/README.md says what each step shows and what stays trusted.
#
#   scripts/hub-rebuild/rebuild.sh <source commit> <deployed commit> <empty work folder>
#
# Needs Linux x86-64, Docker with buildx, git, git-lfs, make, curl, openssl and python3. The results
# land in <work folder>/evidence. Any check that fails stops the script with a non-zero exit.
set -euo pipefail

SOURCE_URL=https://github.com/ShieldedLabs/zero-indexer
DEPLOYED_URL=https://git.caution.co/public/zeronym-hub
CLI_URL=https://git.caution.co/public/cli.git
CLI_COMMIT=523ff1285bba1b89e5a4f924947ee466fa147990
HUB=hub.zcash.caution.co

source_commit=${1:?source commit}
deployed_commit=${2:?deployed commit}
mkdir -p "${3:?work folder}"
work=$(cd "$3" && pwd)
here=$(cd "$(dirname "$0")" && pwd)

fail() { echo "FAILED: $1" >&2; exit 1; }
step() { printf '\n=== %s\n' "$1"; }
settings() { python3 -I "$here/settings.py" "$@"; }

for c in "$source_commit" "$deployed_commit"; do
  [[ $c =~ ^[0-9a-f]{40}$ ]] || fail "not a full commit hash: $c"
done
[ -z "$(ls -A "$work")" ] || fail "$work is not empty"
evidence=$work/evidence
mkdir "$evidence"

# Check out one exact commit. A branch or a tag can move; a commit hash cannot.
checkout() {
  git clone --quiet --no-checkout "$1" "$3"
  git -C "$3" checkout --quiet --detach "$2"
  [ "$(git -C "$3" rev-parse HEAD)" = "$2" ]
  git -C "$3" lfs install --local > /dev/null
  git -C "$3" lfs pull
}

step "1. Ask the live hub what it runs, with a random number it must sign"
# Kept as evidence: the reply carries our number and the measurement, under AWS's signature.
nonce=$(openssl rand -base64 32)
curl -fsS -m 60 -X POST -H 'content-type: application/json' -d "{\"nonce\":\"$nonce\"}" \
  "https://$HUB/attestation" > "$evidence/live-attestation.json"
echo "$nonce" > "$evidence/live-attestation.nonce"
live_commit=$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["manifest"]["app_source"]["commit"])' \
  "$evidence/live-attestation.json")
[ "$live_commit" = "$deployed_commit" ] || fail "the hub now names another deployed commit than $deployed_commit"
echo "The hub names the deployed commit $deployed_commit"

step "2. Compare the operator's published tree with one assembled from its public source"
checkout "$SOURCE_URL" "$source_commit" "$work/source"
checkout "$DEPLOYED_URL" "$deployed_commit" "$work/deployed"
grep -q "^source commit: *$source_commit\$" "$work/deployed/PROVENANCE" ||
  fail "the deployed tree does not name $source_commit as its source"
settings arguments "$work/deployed/caution.hcl" > "$work/arguments"
mapfile -t arguments < "$work/arguments"
(cd "$work/source" && sh hub/deploy/caution/assemble-caution.sh --name zeronym-hub \
  --tls-domain "$HUB" --app-source "$DEPLOYED_URL" "${arguments[@]}" "$work/assembled") > "$work/assemble.log"
(cd "$work" && diff -r --exclude=.git --exclude=caution.hcl assembled deployed) ||
  fail "the deployed code differs from its public source"
{
  echo "Every file except caution.hcl, the settings file: identical"
  settings compare "$work/assembled/caution.hcl" "$work/deployed/caution.hcl"
  settings manifest "$evidence/live-attestation.json" "$deployed_commit" "$work/assembled/caution.hcl"
} | tee "$evidence/comparison.txt"

step "3. Build the hub's program twice from that source"
(cd "$work/source" && env -u EXPECTED -u CTX OUT="$work/program" sh hub/deploy/reproduce.sh) 2>&1 |
  tee "$evidence/program.log"
grep -q '^MATCHES PUBLISHED: ' "$evidence/program.log" || fail "the program has no published hash to equal"

step "4. Build the verifier from its source"
git clone --quiet --no-checkout "$CLI_URL" "$work/cli"
git -C "$work/cli" checkout --quiet --detach "$CLI_COMMIT"
[ "$(git -C "$work/cli" rev-parse HEAD)" = "$CLI_COMMIT" ]
make -C "$work/cli" build-stagex CAUTION_CLI_GIT_SHA="$CLI_COMMIT" OUT_DIR="$work/cli-out" > "$work/cli.log" 2>&1 ||
  { tail -60 "$work/cli.log" >&2; fail "the verifier did not build"; }
cli=$work/cli-out/stagex/caution
sha256sum < "$cli" | sed "s/ .*/  caution at $CLI_COMMIT/" | tee "$evidence/verifier.txt"

step "5. Rebuild the enclave image and compare it with the live hub"
mkdir "$work/image" "$work/home"
(cd "$work/deployed" && XDG_CONFIG_HOME="$work/home" XDG_CACHE_HOME="$work/home" "$cli" verify \
  --attestation-url "https://$HUB/attestation" --workdir "$work/image" --no-cache -v) < /dev/null 2>&1 |
  sed "s#$work#.#g" | tee "$evidence/verify.log"

step "6. Check the image without the verifier"
# The verifier builds whatever commit the hub names. This says it was the one compared above.
mapfile -t built < <(find "$work/image/reproductions/local" -mindepth 2 -maxdepth 2 -name enclave.eif)
[ "${#built[@]}" = 1 ] || fail "expected one image, found ${#built[@]}"
image=${built[0]}
[[ $(basename "$(dirname "$image")") == "$deployed_commit"-* ]] || fail "the image was built from another commit"
cp "$(dirname "$image")/eif-stage/manifest.json" "$evidence/image-manifest.json"
settings manifest "$evidence/image-manifest.json" "$deployed_commit" "$work/assembled/caution.hcl" |
  tee "$evidence/image.txt"
tar -xOf "$(dirname "$image")/eif-stage/app.tar" zero-indexer-hub |
  cmp - "$work/program/out1/zero-indexer-hub" ||
  fail "the program in the image is not the one built in step 3"
echo "The program in the image is the one built in step 3, byte for byte" | tee -a "$evidence/image.txt"
python3 -I "$here/eif-pcrs.py" "$image" | tee "$evidence/measurement.txt"
python3 -I "$here/eif-pcrs.py" --in-reply "$evidence" | tee -a "$evidence/image.txt"

step "The image we built from public source has the measurement the live hub reports."
