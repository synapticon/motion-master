#!/usr/bin/env python3
"""Print the PDO mapping of a device, grouped by PDO (GET .../pdo-mapping).

The server reads the mapping from the object dictionary of the device: 0x1C12 and 0x1C13 name the
assigned PDOs, and each PDO object lists the objects it maps. The script prints each entry with
its bit offset from the start of the outputs or the inputs of the device, its bit length and its
name. --output also saves the mapping as JSON, in the shape that write-pdo-mapping.py takes.

A device without CoE, such as an I/O terminal, has no object dictionary. The server reads its fixed
mapping from the SII, and that mapping cannot be written.

Opens the fieldbus driver, scans and moves the device to PREOP first when needed. A device in
SAFEOP or OP stays there.

    python read-pdo-mapping.py
    python read-pdo-mapping.py --slave 2
    python read-pdo-mapping.py --output files/pdo-mapping.json
"""

import json
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from motion_master_client import AlState, MotionMasterClient, object_address_text, run  # noqa: E402
from options import integer, parser  # noqa: E402


def main():
    ap = parser(__doc__)
    ap.add_argument(
        "--slave", type=integer, default=1, help="the position of the device on the bus"
    )
    ap.add_argument("--output", help="also save the mapping as JSON to this path")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    client = MotionMasterClient.from_config()
    client.init()
    client.ensure_state(AlState.PREOP, positions=[args.slave])

    mapping = client.call("getDevicePdoMapping", path={"slavePosition": args.slave}).json()
    parameters = client.parameters(args.slave)
    names = {(p["index"], p["subindex"]): p["name"] for p in parameters}

    if args.output:
        out = Path(args.output)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(mapping, indent=2))
        print(f"saved -> {out}")

    print(f"origin: {mapping['origin']}")
    for direction in ("outputs", "inputs"):
        print(f"{direction}:")
        for pdo in mapping[direction]:
            print(f"  0x{pdo['pdoIndex']:04X}")
            for e in pdo["entries"]:
                name = names.get((e["index"], e["subindex"]), "")
                print(
                    f"    bit {e['bitOffset']:>4}  {e['bitLength']:>2} bit(s)  "
                    f"{object_address_text(e['index'], e['subindex'])}  {name}"
                )


if __name__ == "__main__":
    run(main)
