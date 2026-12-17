"""Say what two caution.hcl files set differently, ignoring comments and the order of rules.

Network rules are listed apart from everything else: the host applies them, so no measurement
covers them, while the other settings end up in the measured image.
"""

import re
import sys


def read(path):
    text = re.sub(r"(?m)^\s*#.*$", "", open(path, encoding="utf-8").read())
    text = re.sub(r"\s+", " ", text)
    rule = r"(?:egress|ingress) \{[^}]*\}"
    return sorted(re.findall(rule, text)), re.sub(r"\s+", " ", re.sub(rule, "", text)).strip()


ours, theirs = read(sys.argv[1]), read(sys.argv[2])
print("Settings other than network rules:", "identical" if ours[1] == theirs[1] else "DIFFERENT")
for sign, mine, other in (("only in the deployed file:", theirs, ours), ("missing from it:", ours, theirs)):
    for rule in mine[0]:
        if rule not in other[0]:
            print("Network rule", sign, rule)
if ours[0] == theirs[0]:
    print("Network rules: identical")
