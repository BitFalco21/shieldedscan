# Rebuilding the zero-indexer hub

[/network/attestations](https://shieldedscan.xyz/network/attestations) says whether the zero-indexer
hub at `hub.zcash.caution.co` runs its public code. This folder is the evidence for that line.

A Nitro enclave reports a measurement (PCR0, PCR1, PCR2) of the image it booted, signed by AWS. The
site reads it every ten minutes. "Matched" means one thing: we built the image ourselves from public
source, and our image has the same measurement. The builds we did are listed in
[`enclave-releases.ts`](../../src/domain/enclave-releases.ts). Any other measurement reads "not
checked", so an update by the operator withdraws the match until the rebuild is repeated.

## What the rebuild does

[`rebuild.sh`](../../scripts/hub-rebuild/rebuild.sh) runs on a GitHub runner, in
[this workflow](../../.github/workflows/hub-rebuild.yml):

1. Builds the hub's program twice from
   [ShieldedLabs/zero-indexer](https://github.com/ShieldedLabs/zero-indexer). Both builds must equal
   each other and the hash that repository publishes.
2. Assembles the deployment from that source and compares it file by file with the tree the operator
   published. The code must be identical. Differences in the settings file are listed.
3. Builds Caution's verifier from a pinned commit, rebuilds the enclave image with it, and
   challenges the live hub with a random number. The signed reply must carry the same measurement.
4. Computes the measurement again from the image with
   [our own script](../../scripts/hub-rebuild/eif-pcrs.py).

## Run it yourself

On Linux x86-64 with Docker, git-lfs and about 20 GB of free disk:

```sh
scripts/hub-rebuild/rebuild.sh <source commit> <deployed commit> /tmp/hub
```

The commits of each release are in `enclave-releases.ts`. Once the operator deploys a newer version,
the old commits still build, and the comparison with the live hub fails.

## What it does not show

- That the code has no bugs. Nobody here reviewed it line by line.
- Who runs the indexer the hub sends transactions to, or who controls the domain. Those are steps 4
  and 5 of the repository's [audit guide](https://github.com/ShieldedLabs/zero-indexer/blob/main/AUDITING.md).
- Anything about network rules. The host applies them, outside the measured image.

It also trusts AWS's Nitro hardware, and prebuilt parts pinned by hash that we did not build: the
kernel, the boot program, Caddy, BusyBox, OpenSSL and socat, from StageX.
