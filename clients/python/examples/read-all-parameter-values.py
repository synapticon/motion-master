#!/usr/bin/env python3
"""Read the value of every parameter of a device, and print the entries that were not read.

POST /api/devices/{slavePosition}/parameters/read reads the value of every entry of the parameter
list and keeps the list. A PDO-mapped entry comes from the process image while the device exchanges
process data, and every other entry is read by SDO. An entry that fails to read keeps its value,
and its syncState turns from synced to stale. An entry that was never read is unknown.
initialize-parameters.py builds the list again and prints every value.

Opens the fieldbus driver, scans and moves the device to PREOP first when needed, because the
mailbox is live from PREOP up. A device in SAFEOP or OP stays there. A device with no parameter
list gets one first, without values.

    python read-all-parameter-values.py
    python read-all-parameter-values.py --slave 2
"""

import logging
import sys
import time
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from motion_master_client import AlState, MotionMasterClient, object_address_text, run  # noqa: E402
from options import integer, parser  # noqa: E402


def main():
    ap = parser(__doc__)
    ap.add_argument(
        "--slave", type=integer, default=1, help="the position of the device on the bus"
    )
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    client = MotionMasterClient.from_config()
    client.init()
    client.ensure_state(AlState.PREOP, positions=[args.slave])

    if not client.parameters(args.slave):
        print(f"building the parameter list of slave {args.slave}...")
        client.initialize_parameters(args.slave)

    print(f"reading the parameter values of slave {args.slave}...")
    start = time.monotonic()
    params = client.read_all_parameter_values(args.slave)
    seconds = time.monotonic() - start

    for p in params:
        if p["readable"] and p["syncState"] != "synced":
            print(
                f"  {object_address_text(p['index'], p['subindex'])}  "
                f"{p['syncState']:<8}  {p['name']}"
            )
    counts = Counter(p["syncState"] for p in params if p["readable"])
    states = ", ".join(f"{counts[s]} {s}" for s in ("synced", "stale", "unknown", "pending"))
    print(f"{len(params)} parameter(s) in {seconds:.1f} s; readable: {states}")


if __name__ == "__main__":
    run(main)
