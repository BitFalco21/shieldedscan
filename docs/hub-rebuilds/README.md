# Rebuilding the zero-indexer hub

[/network/attestations](https://shieldedscan.xyz/network/attestations) says whether the zero-indexer
hub at `hub.zcash.caution.co` runs its public code. This folder is the evidence for that line.

A Nitro enclave reports a measurement (PCR0, PCR1, PCR2) of the image it booted, signed by AWS. The
site reads it every ten minutes. "Matched" means one thing: we built the image ourselves from public
source, and our image has the same measurement. The builds we did are listed in
[`enclave-releases.ts`](../../src/domain/enclave-releases.ts). Any other measurement reads "not
checked", so an update by the operator withdraws the match until the rebuild is repeated.

Rebuilds so far: [v0.3.0](v0.3.0/README.md), 17 December 2026.

## What the rebuild does

[`rebuild.sh`](../../scripts/hub-rebuild/rebuild.sh) runs on a GitHub runner, in
[this workflow](../../.github/workflows/hub-rebuild.yml). Only its runs started on `main` count. It
stops at the first check that fails.

1. Asks the live hub for a signed reply to a random number, and which commit it deployed.
2. Assembles the deployment from its public source,
   [ShieldedLabs/zero-indexer](https://github.com/ShieldedLabs/zero-indexer), and compares it file by
   file with the tree the operator published. Only outgoing network rules may differ, and those are
   listed. The start command and the platform sources the hub names must be the ones expected.
3. Builds the hub's program twice. Both builds must equal each other and the hash the source
   repository publishes.
4. Builds Caution's verifier from a pinned commit.
5. Rebuilds the enclave image with it and challenges the live hub. The signed reply must carry the
   same measurement.
6. Checks the image without the verifier: it holds the program from step 3 byte for byte, and
   [our own script](../../scripts/hub-rebuild/eif-pcrs.py) computes the same measurement.

## Run it yourself

On Linux x86-64 with Docker, git-lfs and about 30 GB of free disk, in about 40 minutes:

```sh
scripts/hub-rebuild/rebuild.sh <source commit> <deployed commit> /tmp/hub
```

The commits of each release are in `enclave-releases.ts`. Once the operator deploys another version,
the hub no longer names the old one, so step 1 refuses it.

## What it does not show

- That the code has no bugs. Nobody here reviewed it line by line.
- Who runs the indexer the hub sends transactions to, or who controls the domain. Those are steps 4
  and 5 of the repository's
  [audit guide](https://github.com/ShieldedLabs/zero-indexer/blob/main/AUDITING.md).
- Anything about outgoing network rules, the machine's size or its debug setting in the file. They are
  not part of the measured image. AWS's reply shows separately that the enclave is not in debug mode.

What you still trust:

- AWS's Nitro hardware and its signing key.
- Caution's verifier, which checks AWS's signature. The site checks it a second time with its own
  code.
- Caution's platform inside the image (EnclaveOS, its boot proof and network helpers). It is built
  from source here at pinned commits, and not reviewed.
- Prebuilt parts from StageX, pinned by hash and not rebuilt: the compilers, the kernel, the boot
  program, Caddy, BusyBox, OpenSSL and socat.
