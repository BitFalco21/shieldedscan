"""Compute PCR0, PCR1 and PCR2 of a Nitro enclave image, or look for them in the hub's signed reply.

  eif-pcrs.py <image>                  print the three registers
  eif-pcrs.py --in-reply <evidence>    fail unless the reply holds our random number and all three

A register is SHA-384(48 zero bytes + SHA-384(the sections it covers)): kernel, command line and
every ramdisk for PCR0; kernel, command line and the first ramdisk for PCR1; the rest for PCR2.
"""

import base64
import hashlib
import json
import struct
import sys

KERNEL, CMDLINE, RAMDISK = 1, 2, 3
MAX_SECTIONS = 32


def registers(path):
    data = open(path, "rb").read()
    if data[:4] != b".eif":
        sys.exit("not an enclave image")
    count = struct.unpack(">H", data[26:28])[0]
    offsets = struct.unpack(f">{MAX_SECTIONS}Q", data[28 : 28 + 8 * MAX_SECTIONS])
    sections = {KERNEL: [], CMDLINE: [], RAMDISK: []}
    for offset in offsets[:count]:
        kind, _flags, size = struct.unpack(">HHQ", data[offset : offset + 12])
        sections.setdefault(kind, []).append(data[offset + 12 : offset + 12 + size])
    boot = sections[KERNEL] + sections[CMDLINE]
    ramdisks = sections[RAMDISK]
    for name, parts in (
        ("PCR0", boot + ramdisks),
        ("PCR1", boot + ramdisks[:1]),
        ("PCR2", ramdisks[1:]),
    ):
        inner = hashlib.sha384(b"".join(parts)).digest()
        print(hashlib.sha384(bytes(48) + inner).hexdigest(), name)


def in_reply(evidence):
    """A byte search, not a signature check: the verifier and the site check AWS's signature."""
    reply = json.load(open(f"{evidence}/live-attestation.json", encoding="utf-8"))
    document = base64.b64decode(reply["document"])
    if base64.b64decode(open(f"{evidence}/live-attestation.nonce").read()) not in document:
        sys.exit("the hub's reply does not carry our random number")
    for line in open(f"{evidence}/measurement.txt"):
        value, name = line.split()
        if bytes.fromhex(value) not in document:
            sys.exit(f"the hub's reply does not carry our {name}")
    print("The hub's reply to our random number carries this measurement")


if sys.argv[1] == "--in-reply":
    in_reply(sys.argv[2])
else:
    registers(sys.argv[1])
