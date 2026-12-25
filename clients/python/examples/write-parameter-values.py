#!/usr/bin/env python3
"""Write many parameters of one or more devices in one request (POST /api/devices/parameters/write).

Each argument is SLAVE:INDEX:SUBINDEX=VALUE. An integer is decimal or 0x-prefixed hex, a number with
a fraction is a real number, and any other text is a string. The server converts each value to the
data type of the parameter. It sends the value in the process data when the object is output-mapped
and the device exchanges process data, and with an SDO write otherwise. The script prints one line
for each value, and ends with exit code 1 when one was not written.

A write to a parameter that controls the drive, such as a target, takes effect at once. Run
store-parameters.py to keep the values across a power cycle.

Opens the fieldbus driver, scans and moves the devices to PREOP first when needed. A device in
SAFEOP or OP stays there.

    python write-parameter-values.py 1:0x6060:0=8 2:0x6060:0=8
    python write-parameter-values.py 1:0x607D:1=-100000 1:0x607D:2=100000
"""

import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from motion_master_client import AlState, MotionMasterClient, object_address_text, run  # noqa: E402
from options import assignment, parser  # noqa: E402


def main():
    ap = parser(__doc__)
    ap.add_argument(
        "assignments",
        nargs="+",
        type=assignment,
        metavar="SLAVE:INDEX:SUBINDEX=VALUE",
        help="a value to write, such as 1:0x6060:0=8",
    )
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    client = MotionMasterClient.from_config()
    client.init()
    positions = sorted({position for position, _, _ in args.assignments})
    client.ensure_state(AlState.PREOP, positions=positions)

    failed = False
    for result in client.write_parameter_values(args.assignments):
        address = object_address_text(result["index"], result["subindex"])
        outcome = result["error"] or f"written by {result['via'].upper()}"
        failed = failed or result["error"] is not None
        print(f"slave {result['slavePosition']} {address}: {outcome}")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    run(main)
