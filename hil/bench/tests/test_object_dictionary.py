"""Build the parameter list of each device, and read and write the entries of its object dictionary."""

from __future__ import annotations

import time

from motion_master_client import AlState

from bench import Bench, server_timing_metrics

_DEVICE_TYPE = (0x1000, 0)
_VENDOR_ID = (0x1018, 1)


def _by_address(parameters: list[dict]) -> dict[tuple[int, int], dict]:
    return {(p["index"], p["subindex"]): p for p in parameters}


def test_initialize_parameters_builds_the_list_of_every_device(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    counts = []

    for device in devices:
        path = {"slavePosition": device["slavePosition"]}
        definitions = bench.client.call(
            "initializeDeviceParameters", path=path, query={"readValues": "false"}
        )
        start = time.monotonic()
        with_values = bench.client.call(
            "initializeDeviceParameters", path=path, query={"readValues": "true"}
        )
        seconds = time.monotonic() - start

        for response in [definitions, with_values]:
            assert response.status_code == 200, response.text
            assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
        listed = definitions.json()
        read = with_values.json()
        addresses = [(p["index"], p["subindex"]) for p in listed]
        assert addresses == sorted(addresses), device
        assert len(set(addresses)) == len(addresses), device
        assert [(p["index"], p["subindex"]) for p in read] == addresses, device
        assert _by_address(listed)[_DEVICE_TYPE]["name"], device
        # A read entry carries its value, so the vendor ID in the dictionary is the one that the
        # scan read from the SII.
        vendor = _by_address(read)[_VENDOR_ID]
        assert vendor["syncState"] == "synced", vendor
        assert vendor["value"] == device["vendorId"], (vendor, device)
        unread = [p for p in read if p["readable"] and p["syncState"] != "synced"]
        counts.append(
            f"{device['productName']}: {len(listed)} entries, values in {seconds:.1f} s, "
            f"{len(unread)} not read"
        )

    record_property("message", "; ".join(counts))


def test_initialize_parameters_refuses_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    count = len(bench.description.devices)
    before = bench.client.call("getDeviceParameters", path={"slavePosition": 2}).json()
    assert before, "the automatic read at PREOP gave device 2 no parameter list"

    requests = {
        "a position that is not a number": ({"slavePosition": "x"}, None, 400),
        "readValues=1": ({"slavePosition": 2}, {"readValues": "1"}, 400),
        "readValues=True": ({"slavePosition": 2}, {"readValues": "True"}, 400),
        "a position with no device": ({"slavePosition": count + 1}, None, 404),
    }
    answers = {
        name: bench.client.call("initializeDeviceParameters", path=p, query=q, check=False)
        for name, (p, q, _) in requests.items()
    }
    # In INIT the device has no mailbox, so the route refuses before it reads anything.
    bench.client.restart(AlState.INIT, positions=[2])
    no_mailbox = bench.client.call(
        "initializeDeviceParameters", path={"slavePosition": 2}, check=False
    )
    after = bench.client.call("getDeviceParameters", path={"slavePosition": 2}).json()

    for name, (_, _, status) in requests.items():
        assert answers[name].status_code == status, (name, answers[name].text)
        assert answers[name].json()["error"], (name, answers[name].text)
    assert no_mailbox.status_code == 409, no_mailbox.text
    assert "INIT" in no_mailbox.json()["error"], no_mailbox.text
    assert len(after) == len(before), "the refusal changed the parameter list"
    record_property("message", f"{len(requests)} requests got 400 or 404, INIT got 409")
