"""Read the PDO mapping of each device."""

from __future__ import annotations

from motion_master_client import AlState

from bench import Bench, server_timing_metrics

# The PDO assignment object of each direction: the PDOs that the device exchanges.
_ASSIGNMENT = {"outputs": 0x1C12, "inputs": 0x1C13}


def _assigned_pdos(bench: Bench, position: int, assignment: int) -> dict[int, int]:
    """Read the assigned PDOs over SDO, in order, each with its number of entries.

    A Circulo with a Safe Motion Module assigns its alignment PDOs 0x1701 and 0x1B01, and refuses a
    read of them (synapticon/somanet_software#5862). Such a PDO has no entries.
    """
    pdos = {}
    for slot in range(1, bench.client.read_sdo(position, assignment, 0)[0] + 1):
        pdo = int.from_bytes(bench.client.read_sdo(position, assignment, slot), "little")
        if pdo == 0:
            continue
        path = {"slavePosition": position, "index": pdo, "subindex": 0}
        count = bench.client.call("readSdo", path=path, check=False)
        if count.status_code != 200:
            assert "0x06020000" in count.json()["error"], (position, hex(pdo), count.text)
            pdos[pdo] = 0
            continue
        pdos[pdo] = count.json()["data"][0]
    return pdos


def _entries(mapping: dict, direction: str) -> list[dict]:
    return [entry for pdo in mapping[direction] for entry in pdo["entries"]]


def test_get_pdo_mapping_reads_what_the_device_assigns(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    mappings = {}
    lines = []

    for device in devices:
        position = device["slavePosition"]
        response = bench.client.call("getDevicePdoMapping", path={"slavePosition": position})
        assert response.status_code == 200, response.text
        assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
        mapping = mappings[position] = response.json()
        # Every device of the bench has CoE.
        assert mapping["origin"] == "objectDictionary", device

        for direction, assignment in _ASSIGNMENT.items():
            pdos = [(pdo["pdoIndex"], len(pdo["entries"])) for pdo in mapping[direction]]
            assigned = list(_assigned_pdos(bench, position, assignment).items())
            assert pdos == assigned, (device, direction)
            entries = _entries(mapping, direction)
            assert entries, (device, direction)
            offset = 0
            for entry in entries:
                assert entry["bitOffset"] == offset, (device, direction, entry)
                offset += entry["bitLength"]
        lines.append(
            f"{device['productName']}: {len(_entries(mapping, 'outputs'))} outputs, "
            f"{len(_entries(mapping, 'inputs'))} inputs"
        )

    # A device that exchanges process data still answers over its mailbox, with the same mapping.
    bench.client.restart(AlState.SAFEOP)
    for position, mapping in mappings.items():
        path = {"slavePosition": position}
        assert bench.client.call("getDevicePdoMapping", path=path).json() == mapping, position
    record_property("message", "; ".join(lines))


def test_get_pdo_mapping_refuses_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    count = len(bench.description.devices)
    path = {"slavePosition": 2}
    before = bench.client.call("getDevicePdoMapping", path=path).json()
    requests = {
        "a position that is not a number": ("x", 400),
        "a position with no device": (count + 1, 404),
    }
    answers = {
        name: bench.client.call("getDevicePdoMapping", path={"slavePosition": p}, check=False)
        for name, (p, _) in requests.items()
    }
    # In INIT the device has no mailbox, so there is nothing to read the mapping from. The other
    # devices still answer.
    bench.client.restart(AlState.INIT, positions=[2])
    no_mailbox = bench.client.call("getDevicePdoMapping", path=path, check=False)
    others = [
        bench.client.call("getDevicePdoMapping", path={"slavePosition": p}, check=False)
        for p in range(1, count + 1)
        if p != 2
    ]
    bench.client.restart(AlState.PREOP, positions=[2])
    after = bench.client.call("getDevicePdoMapping", path=path).json()

    for name, (_, status) in requests.items():
        assert answers[name].status_code == status, (name, answers[name].text)
        assert answers[name].json()["error"], (name, answers[name].text)
    assert no_mailbox.status_code == 409, no_mailbox.text
    assert "INIT" in no_mailbox.json()["error"], no_mailbox.text
    assert "fieldbus" in server_timing_metrics(no_mailbox.headers["Server-Timing"])
    assert [r.status_code for r in others] == [200] * (count - 1), [r.text for r in others]
    assert after == before
    record_property("message", f"{len(requests)} requests got 400 or 404, and INIT got 409")
