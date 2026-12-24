#!/usr/bin/env python3
"""Write the PDO mapping of a device from a JSON file (PUT .../pdo-mapping).

The file has the shape that read-pdo-mapping.py --output saves: "outputs" lists the RxPDO
objects (0x16xx) and "inputs" the TxPDO objects (0x1Axx), each with its entries in order. The
order of the objects is the order of the sync manager assignment. An empty list clears that
direction. The script ignores the bitOffset of an entry, because the device derives the offsets.

The mapping objects are writable only in PREOP, so the script restarts the device through INIT
to PREOP, writes the mapping, and moves the device back to SAFEOP or OP when it was there. The
server then maps the process image of the whole bus again from the new mapping, which pauses the
bus briefly. The script prints the mapping that the device reports back.

Opens the fieldbus driver and scans first when needed.

    python read-pdo-mapping.py --output files/pdo-mapping.json
    python write-pdo-mapping.py --file files/pdo-mapping.json
"""

import json
import logging
import sys
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from motion_master_client import (  # noqa: E402
    AlState,
    MotionMasterClient,
    error_line,
    object_address_text,
    run,
)
from options import integer, parser  # noqa: E402


def request_objects(objects):
    """Return the PDO objects of one direction without the bit offsets that the device derives."""
    return [
        {
            "pdoIndex": o["pdoIndex"],
            "entries": [
                {"index": e["index"], "subindex": e["subindex"], "bitLength": e["bitLength"]}
                for e in o["entries"]
            ],
        }
        for o in objects
    ]


def main():
    ap = parser(__doc__)
    ap.add_argument(
        "--slave", type=integer, default=1, help="the position of the device on the bus"
    )
    ap.add_argument("--file", required=True, help="the mapping as JSON")
    args = ap.parse_args()
    mapping = json.loads(Path(args.file).read_text())
    # Checked here, because the write comes only after the device went through INIT.
    if mapping.get("origin") == "sii":
        sys.exit(f"error: {args.file} holds a mapping from an SII, which cannot be written")
    body = {
        "outputs": request_objects(mapping["outputs"]),
        "inputs": request_objects(mapping["inputs"]),
    }

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    client = MotionMasterClient.from_config()
    client.init()
    client.ensure_scanned()

    query = {"positions": str(args.slave)}
    previous = client.call("getDeviceStates", query=query).json()[0]["alState"]

    # Through INIT, never down from SAFEOP or OP. On an Integro, a write of the mapping objects
    # aborts with 0x08000000 after SAFEOP -> PREOP or OP -> PREOP, and passes after
    # INIT -> PREOP. The firmware source points at its application processor, which learns only
    # of a transition upwards and so checks the write against the rights of the state before.
    restart = client.call(
        "restartDevices", body={"positions": [args.slave], "state": AlState.PREOP}
    )
    if not restart.json()["ok"]:
        sys.exit(f"slave {args.slave} did not reach PREOP through INIT")

    try:
        r = client.call("writeDevicePdoMapping", path={"slavePosition": args.slave}, body=body)
    except requests.HTTPError as error:
        # A failed write is not undone, so the device stays in PREOP, where its mapping can be read
        # and written again.
        sys.exit(f"error: {error_line(error)}\nslave {args.slave} stays in PREOP")
    read_back = r.json()

    # A device that came from below PREOP stays in PREOP, which is where its mapping applies.
    if previous in (AlState.SAFEOP, AlState.OP):
        client.ensure_state(previous, positions=[args.slave], exact=True)

    for direction in ("outputs", "inputs"):
        print(f"{direction}:")
        for pdo in read_back[direction]:
            entries = ", ".join(
                f"{object_address_text(e['index'], e['subindex'])}/{e['bitLength']}"
                for e in pdo["entries"]
            )
            print(f"  0x{pdo['pdoIndex']:04X}  {entries}")


if __name__ == "__main__":
    run(main)
