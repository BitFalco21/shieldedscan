"""Print PCR0, PCR1 and PCR2 of a Nitro enclave image, in the format `nitro-cli` writes them.

A register is SHA-384(48 zero bytes + SHA-384(the sections it covers)): kernel, command line and
every ramdisk for PCR0; kernel, command line and the first ramdisk for PCR1; the rest for PCR2.
"""

import hashlib
import struct
import sys

KERNEL, CMDLINE, RAMDISK = 1, 2, 3
MAX_SECTIONS = 32

data = open(sys.argv[1], "rb").read()
if data[:4] != b".eif":
    sys.exit("not an enclave image")
count = struct.unpack(">H", data[26:28])[0]
offsets = struct.unpack(f">{MAX_SECTIONS}Q", data[28 : 28 + 8 * MAX_SECTIONS])

sections = {KERNEL: [], CMDLINE: [], RAMDISK: []}
for offset in offsets[:count]:
    kind, _flags, size = struct.unpack(">HHQ", data[offset : offset + 12])
    sections.setdefault(kind, []).append(data[offset + 12 : offset + 12 + size])


def register(parts):
    return hashlib.sha384(bytes(48) + hashlib.sha384(b"".join(parts)).digest()).hexdigest()


boot = sections[KERNEL] + sections[CMDLINE]
ramdisks = sections[RAMDISK]
print(register(boot + ramdisks), "PCR0")
print(register(boot + ramdisks[:1]), "PCR1")
print(register(ramdisks[1:]), "PCR2")
