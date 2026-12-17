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

for c in "$source_commit" "$deployed_commit"; do
  [[ $c =~ ^[0-9a-f]{40}$ ]] || { echo "not a full commit hash: $c" >&2; exit 2; }
done
[ -z "$(ls -A "$work")" ] || { echo "$work is not empty" >&2; exit 2; }
evidence=$work/evidence
mkdir "$evidence"

step() { printf '\n=== %s\n' "$1"; }

# Check out one exact commit. A branch or a tag can move; a commit hash cannot.
checkout() {
  git clone --quiet --no-checkout "$1" "$3"
  git -C "$3" checkout --quiet --detach "$2"
  [ "$(git -C "$3" rev-parse HEAD)" = "$2" ]
  git -C "$3" lfs install --local > /dev/null
  git -C "$3" lfs pull
}

step "1. Build the hub's program twice from its public source"
checkout "$SOURCE_URL" "$source_commit" "$work/source"
(cd "$work/source" && OUT="$work/program" sh hub/deploy/reproduce.sh) 2>&1 | tee "$evidence/program.log"

step "2. Compare the operator's published tree with one assembled from that source"
checkout "$DEPLOYED_URL" "$deployed_commit" "$work/deployed"
grep -q "^source commit: *$source_commit\$" "$work/deployed/PROVENANCE" ||
  { echo "the deployed tree does not name $source_commit as its source" >&2; exit 1; }
# The operator's own settings. They are inputs to the assembly, and the result is compared below.
setting() { sed -nE "s/^ *$1 *= *\"([^\"]*)\".*/\1/p" "$work/deployed/caution.hcl"; }
[ -z "$(setting ZIH_NYM)" ] || { echo "this hub uses the mixnet: assemble it by hand" >&2; exit 1; }
submit=()
[ "$(setting ZIH_HTTP_SUBMIT)" != true ] || submit=(--http-submit)
(cd "$work/source" && sh hub/deploy/caution/assemble-caution.sh --name zeronym-hub \
  --indexers "$(setting ZIH_INDEXERS)" --indexer-tls "$(setting ZIH_INDEXER_TLS)" \
  --network "$(setting ZIH_NETWORK)" --tls-domain "$HUB" --app-source "$DEPLOYED_URL" \
  "${submit[@]}" "$work/assembled") > "$work/assemble.log"
if (cd "$work" && diff -r --exclude=.git --exclude=caution.hcl assembled deployed); then
  echo "Every file except caution.hcl is identical."
else
  echo "the deployed code differs from its public source" >&2
  exit 1
fi
(cd "$work" && diff -u assembled/caution.hcl deployed/caution.hcl) > "$evidence/settings.diff" || true
echo "caution.hcl, the settings file: $(grep -cE '^[-+][^-+]' "$evidence/settings.diff" || true) changed lines, comments included."
python3 -I "$here/settings.py" "$work/assembled/caution.hcl" "$work/deployed/caution.hcl" |
  tee "$evidence/settings.txt"

step "3. Build the verifier from its source"
git clone --quiet --no-checkout "$CLI_URL" "$work/cli"
git -C "$work/cli" checkout --quiet --detach "$CLI_COMMIT"
[ "$(git -C "$work/cli" rev-parse HEAD)" = "$CLI_COMMIT" ]
make -C "$work/cli" build-stagex CAUTION_CLI_GIT_SHA="$CLI_COMMIT" OUT_DIR="$work/cli-out" > "$work/cli.log" 2>&1 ||
  { tail -60 "$work/cli.log" >&2; exit 1; }
cli=$work/cli-out/stagex/caution
sha256sum < "$cli" | sed "s/ .*/  caution CLI at $CLI_COMMIT/" | tee "$evidence/verifier.txt"

step "4. Rebuild the enclave image and challenge the live hub"
mkdir "$work/image" "$work/home"
(cd "$work/deployed" && XDG_CONFIG_HOME="$work/home" XDG_CACHE_HOME="$work/home" "$cli" verify \
  --attestation-url "https://$HUB/attestation" --workdir "$work/image" --no-cache -v) < /dev/null 2>&1 |
  sed "s#$work#.#g" | tee "$evidence/verify.log"

step "5. Compute the measurement again, without the verifier"
image=$(find "$work/image" -name enclave.eif -path '*-config-*' -not -path '*/eif-stage/*')
python3 -I "$here/eif-pcrs.py" "$image" | tee "$evidence/measurement.txt"
diff <(sort "$evidence/measurement.txt") <(sort "$(dirname "$image")/enclave.pcrs") ||
  { echo "the verifier reported another measurement than the image has" >&2; exit 1; }

# The hub's signed reply to a random number of ours, kept so anyone can check AWS's signature later.
nonce=$(openssl rand -hex 32)
curl -fsS -m 60 -X POST -H 'content-type: application/json' -d "{\"nonce\":\"$nonce\"}" \
  "https://$HUB/attestation" > "$evidence/live-attestation.json"
echo "$nonce" > "$evidence/live-attestation.nonce"

step "The image built from public source has the measurement the live hub reports."
