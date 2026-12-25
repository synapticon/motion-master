#!/usr/bin/env python3
"""Read many parameters of one or more devices in one request (POST /api/devices/parameters/read).

Each argument is SLAVE:INDEX:SUBINDEX. The server takes a value from the process data when the
object is mapped and the device exchanges process data, and reads it with an SDO read otherwise. The
script prints one line for each parameter, and ends with exit code 1 when one was not read.

Opens the fieldbus driver, scans and moves the devices to PREOP first when needed. A device in
SAFEOP or OP stays there.

    python read-parameter-values.py 1:0x6041:0 2:0x6041:0
    python read-parameter-values.py 1:0x6064:0 1:0x606C:0
"""

import json
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from motion_master_client import AlState, MotionMasterClient, object_address_text, run  # noqa: E402
from options import parameter_address, parser  # noqa: E402


def main():
    ap = parser(__doc__)
    ap.add_argument(
        "objects",
        nargs="+",
        type=parameter_address,
        metavar="SLAVE:INDEX:SUBINDEX",
        help="a parameter to read, such as 1:0x6041:0",
    )
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    client = MotionMasterClient.from_config()
    client.init()
    client.ensure_state(AlState.PREOP, positions=sorted({position for position, _ in args.objects}))

    failed = False
    for result in client.read_parameter_values(args.objects):
        address = object_address_text(result["index"], result["subindex"])
        failed = failed or result["error"] is not None
        value = json.dumps(result["value"], ensure_ascii=False, separators=(",", ":"))
        outcome = f": {result['error']}" if result["error"] else f" = {value}"
        print(f"slave {result['slavePosition']} {address}{outcome}")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    run(main)
