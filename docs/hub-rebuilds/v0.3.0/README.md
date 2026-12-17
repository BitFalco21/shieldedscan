# Hub v0.3.0, rebuilt 17 December 2026

Every check passed: the image built from public source has the measurement the live hub reports.

- Run: [50092219453](https://github.com/BitFalco21/shieldedscan/actions/runs/50092219453), on
  `main` at `0d60ef2d8b23c5cb5de1e99e7ac9aa144c38781e`. GitHub deletes a run's logs after 90 days, so
  its evidence files are copied here unchanged.
- Source: `15206e145c70f9e8ac7a57cd6a470ef6a037779e` of
  [ShieldedLabs/zero-indexer](https://github.com/ShieldedLabs/zero-indexer)
- Deployed tree: `9cb53003519c6f3f77a5bbef35bc1a4a2ed441bb` of
  [the operator's repository](https://git.caution.co/public/zeronym-hub)

| File                                              | What it holds                                                     |
| ------------------------------------------------- | ----------------------------------------------------------------- |
| `measurement.txt`                                 | PCR0, PCR1 and PCR2 of our image, computed by our script          |
| `image.txt`                                       | The checks on that image                                          |
| `comparison.txt`                                  | The operator's published tree against its public source           |
| `program.log`                                     | The program built twice, and its hash                             |
| `verify.log`                                      | Caution's verifier rebuilding the image and checking the live hub |
| `verifier.txt`                                    | The hash of that verifier, built from source                      |
| `image-manifest.json`                             | The manifest inside our image                                     |
| `live-attestation.json`, `live-attestation.nonce` | The hub's signed reply, and the random number we sent             |

[How the rebuild works, and what it does not show](../README.md)
