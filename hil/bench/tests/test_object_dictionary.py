"""Build the parameter list of each device, and read and write the entries of its object dictionary."""

from __future__ import annotations

import time

from motion_master_client import AlState, Cia402, Profile

from bench import Bench, server_timing_metrics

_DEVICE_TYPE = (0x1000, 0)
_VENDOR_ID = (0x1018, 1)
# The required properties of the DeviceParameter schema in swagger.yml.
_REQUIRED_FIELDS = {
    "index",
    "subindex",
    "name",
    "objectCode",
    "dataType",
    "dataTypeName",
    "bitLength",
    "access",
    "readable",
    "writable",
    "rxPdoMappable",
    "txPdoMappable",
    "pdoMappingObject",
    "origin",
    "value",
    "syncState",
}


def _by_address(parameters: list[dict]) -> dict[tuple[int, int], dict]:
    return {(p["index"], p["subindex"]): p for p in parameters}


def _cache_entry(bench: Bench, device: dict, version: str) -> dict | None:
    """Return the parameter cache file of a device with firmware `version`, or None."""
    for entry in bench.client.call("listParameterCacheFiles").json():
        same_product = (entry["vendorId"], entry["productCode"]) == (
            device["vendorId"],
            device["productCode"],
        )
        if same_product and entry["firmwareVersion"] == version:
            return entry
    return None


def _initialize(bench: Bench, path: dict, read_values: bool) -> tuple[list[dict], float]:
    """Call initializeDeviceParameters, check the answer, and return the list and the seconds."""
    start = time.monotonic()
    response = bench.client.call(
        "initializeDeviceParameters",
        path=path,
        query={"readValues": "true" if read_values else "false"},
    )
    seconds = time.monotonic() - start
    assert response.status_code == 200, response.text
    assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
    return response.json(), seconds


def test_initialize_parameters_reads_with_and_without_the_cache(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    lines = []

    for device in devices:
        position = device["slavePosition"]
        path = {"slavePosition": position}
        version = bench.client.read_parameter_value(position, Profile.MANUFACTURER_SOFTWARE_VERSION)
        lists = {}
        seconds = {}

        # Each variant without the cache starts from a deleted file. Only a read of the dictionary
        # from the device writes the file, so a file that is back after the call proves the read.
        for read_values in [False, True]:
            entry = _cache_entry(bench, device, version)
            if entry:
                bench.client.call("deleteParameterCacheFile", path={"id": entry["id"]})
            assert _cache_entry(bench, device, version) is None, device
            live = ("device", read_values)
            lists[live], seconds[live] = _initialize(bench, path, read_values)
            written = _cache_entry(bench, device, version)
            assert written, f"device {position}: the read wrote no cache file"
            assert written["parameterCount"] == len(lists[live]), (written, len(lists[live]))

            cached = ("cache", read_values)
            lists[cached], seconds[cached] = _initialize(bench, path, read_values)
            assert _cache_entry(bench, device, version) == written, device

        addresses = [(p["index"], p["subindex"]) for p in lists[("device", False)]]
        assert addresses == sorted(addresses), device
        assert len(set(addresses)) == len(addresses), device
        for variant, listed in lists.items():
            assert [(p["index"], p["subindex"]) for p in listed] == addresses, (device, variant)
        assert _by_address(lists[("device", False)])[_DEVICE_TYPE]["name"], device
        # A read entry carries its value, so the vendor ID in the dictionary is the one that the
        # scan read from the SII.
        for variant in [("device", True), ("cache", True)]:
            vendor = _by_address(lists[variant])[_VENDOR_ID]
            assert vendor["syncState"] == "synced", (variant, vendor)
            assert vendor["value"] == device["vendorId"], (variant, vendor, device)
            unread = [p for p in lists[variant] if p["readable"] and p["syncState"] != "synced"]
            assert not unread, (variant, [(p["index"], p["subindex"]) for p in unread][:10])

        objects = len({index for index, _ in addresses})
        lines.append(
            f"{device['productName']}: {len(addresses)} entries in {objects} objects; "
            f"device {seconds[('device', False)]:.1f} s, cache {seconds[('cache', False)]:.1f} s, "
            f"device with values {seconds[('device', True)]:.1f} s, "
            f"cache with values {seconds[('cache', True)]:.1f} s"
        )

    record_property("message", "; ".join(lines))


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


def test_get_parameters_serves_the_list_with_no_bus_access(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    lists = {}

    for device in devices:
        path = {"slavePosition": device["slavePosition"]}
        response = bench.client.call("getDeviceParameters", path=path)
        assert response.status_code == 200, response.text
        assert server_timing_metrics(response.headers["Server-Timing"]) == ["server"], device
        listed = response.json()
        assert listed, f"the automatic read at PREOP gave device {path} no parameter list"
        addresses = [(p["index"], p["subindex"]) for p in listed]
        assert addresses == sorted(set(addresses)), device
        for parameter in listed:
            missing = _REQUIRED_FIELDS - parameter.keys()
            assert not missing, (device, parameter["index"], parameter["subindex"], missing)
        lists[device["slavePosition"]] = listed

    # In INIT no device answers a mailbox request, so a list that comes back unchanged did not
    # come from the bus.
    bench.client.restart(AlState.INIT)
    for position, listed in lists.items():
        response = bench.client.call("getDeviceParameters", path={"slavePosition": position})
        assert response.json() == listed, f"device {position}: the list changed in INIT"

    counts = ", ".join(f"device {position}: {len(listed)}" for position, listed in lists.items())
    record_property("message", f"entries per device: {counts}; the same lists in INIT")


def test_get_parameters_refuses_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    count = len(bench.description.devices)
    requests = {
        "a position that is not a number": ({"slavePosition": "x"}, 400),
        "a position with no device": ({"slavePosition": count + 1}, 404),
    }
    for name, (path, status) in requests.items():
        response = bench.client.call("getDeviceParameters", path=path, check=False)
        assert response.status_code == status, (name, response.text)
        assert response.json()["error"], (name, response.text)
    record_property("message", f"{len(requests)} requests got 400 or 404")


def test_read_all_parameter_values_reads_every_readable_entry(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    lines = []

    for device in devices:
        position = device["slavePosition"]
        path = {"slavePosition": position}
        # The automatic read at PREOP builds the list without values, so every value starts unread.
        before = bench.client.call("getDeviceParameters", path=path).json()
        assert before, f"the automatic read at PREOP gave device {position} no parameter list"

        start = time.monotonic()
        response = bench.client.call("readAllDeviceParameterValues", path=path)
        seconds = time.monotonic() - start
        assert response.status_code == 200, response.text
        assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
        listed = response.json()

        addresses = [(p["index"], p["subindex"]) for p in listed]
        assert addresses == [(p["index"], p["subindex"]) for p in before], device
        unread = [p for p in listed if p["readable"] and p["syncState"] != "synced"]
        assert not unread, (device, [(p["index"], p["subindex"], p["syncState"]) for p in unread])
        assert _by_address(listed)[_VENDOR_ID]["value"] == device["vendorId"], device
        # A write-only entry is not read, so it keeps the state it had before the call.
        write_only = [p for p in listed if not p["readable"]]
        for p in write_only:
            assert p["syncState"] == _by_address(before)[(p["index"], p["subindex"])]["syncState"]
        assert bench.client.call("getDeviceParameters", path=path).json() == listed, device

        # The helper of the client calls the same route.
        helper = bench.client.read_all_parameter_values(position)
        assert [(p["index"], p["subindex"]) for p in helper] == addresses, device

        skipped = ", ".join(f"0x{p['index']:04X}:{p['subindex']:02X}" for p in write_only)
        lines.append(
            f"{device['productName']}: {len(listed)} entries in {seconds:.1f} s, "
            f"write-only: {skipped or 'none'}"
        )

    record_property("message", "; ".join(lines))


def test_read_all_parameter_values_refuses_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    count = len(bench.description.devices)
    requests = {
        "a position that is not a number": ({"slavePosition": "x"}, 400),
        "a position with no device": ({"slavePosition": count + 1}, 404),
    }
    answers = {
        name: bench.client.call("readAllDeviceParameterValues", path=p, check=False)
        for name, (p, _) in requests.items()
    }
    before = bench.client.call("getDeviceParameters", path={"slavePosition": 2}).json()
    # In INIT the device has no mailbox, so the route refuses before it reads anything.
    bench.client.restart(AlState.INIT, positions=[2])
    no_mailbox = bench.client.call(
        "readAllDeviceParameterValues", path={"slavePosition": 2}, check=False
    )
    after = bench.client.call("getDeviceParameters", path={"slavePosition": 2}).json()

    for name, (_, status) in requests.items():
        assert answers[name].status_code == status, (name, answers[name].text)
        assert answers[name].json()["error"], (name, answers[name].text)
    assert no_mailbox.status_code == 409, no_mailbox.text
    assert "INIT" in no_mailbox.json()["error"], no_mailbox.text
    assert after == before, "the refusal changed the parameter list"
    record_property("message", f"{len(requests)} requests got 400 or 404, INIT got 409")


def test_read_parameter_reads_the_device_or_the_cache(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    lines = []

    for device in devices:
        position = device["slavePosition"]
        vendor = {"slavePosition": position, "index": 0x1018, "subindex": 1}

        live = bench.client.call("readDeviceParameterValue", path=vendor)
        assert live.status_code == 200, live.text
        assert "fieldbus" in server_timing_metrics(live.headers["Server-Timing"])
        assert live.json()["value"] == device["vendorId"], device
        assert live.json()["syncState"] == "synced", device

        # The same object, with the index and the subindex in hex.
        hex_path = {"slavePosition": position, "index": "0x1018", "subindex": "0x01"}
        in_hex = bench.client.call("readDeviceParameterValue", path=hex_path).json()
        assert in_hex["value"] == device["vendorId"], device

        cached = bench.client.call(
            "readDeviceParameterValue", path=vendor, query={"source": "cache"}
        )
        assert cached.status_code == 200, cached.text
        assert server_timing_metrics(cached.headers["Server-Timing"]) == ["server"], device
        assert cached.json()["value"] == device["vendorId"], device

        helper = bench.client.read_parameter_value(position, Profile.IDENTITY_OBJECT_VENDOR_ID)
        assert helper == device["vendorId"], device

        # A write-only entry is refused before the bus with source=auto, and served from the cache.
        listed = bench.client.call("getDeviceParameters", path={"slavePosition": position}).json()
        write_only = [p for p in listed if not p["readable"]]
        for p in write_only:
            path = {"slavePosition": position, "index": p["index"], "subindex": p["subindex"]}
            refused = bench.client.call("readDeviceParameterValue", path=path, check=False)
            assert refused.status_code == 400, refused.text
            assert "write-only" in refused.json()["error"], refused.text
            served = bench.client.call(
                "readDeviceParameterValue", path=path, query={"source": "cache"}
            )
            assert served.status_code == 200, served.text

        skipped = ", ".join(f"0x{p['index']:04X}:{p['subindex']:02X}" for p in write_only)
        lines.append(f"{device['productName']}: write-only refused: {skipped or 'none'}")

    record_property("message", "; ".join(lines))


def test_read_parameter_refuses_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    count = len(bench.description.devices)
    vendor = {"slavePosition": 2, "index": 0x1018, "subindex": 1}
    requests = {
        "a position that is not a number": ({**vendor, "slavePosition": "x"}, None, 400),
        "an index that is not a number": ({**vendor, "index": "x"}, None, 400),
        "source=cahce": (vendor, {"source": "cahce"}, 400),
        "source=Cache": (vendor, {"source": "Cache"}, 400),
        "a position with no device": ({**vendor, "slavePosition": count + 1}, None, 404),
        "an address the device does not have": ({**vendor, "index": 0x5FFF}, None, 404),
    }
    answers = {
        name: bench.client.call("readDeviceParameterValue", path=p, query=q, check=False)
        for name, (p, q, _) in requests.items()
    }
    # In INIT the device has no mailbox, so source=auto is refused and source=cache still answers.
    bench.client.restart(AlState.INIT, positions=[2])
    no_mailbox = bench.client.call("readDeviceParameterValue", path=vendor, check=False)
    cached = bench.client.call(
        "readDeviceParameterValue", path=vendor, query={"source": "cache"}, check=False
    )

    for name, (_, _, status) in requests.items():
        assert answers[name].status_code == status, (name, answers[name].text)
        assert answers[name].json()["error"], (name, answers[name].text)
    assert no_mailbox.status_code == 409, no_mailbox.text
    assert "INIT" in no_mailbox.json()["error"], no_mailbox.text
    assert cached.status_code == 200, cached.text
    record_property(
        "message", f"{len(requests)} requests got 400 or 404, INIT got 409 and cache 200"
    )


def _entry(bench: Bench, position: int, index: int, subindex: int) -> dict | None:
    listed = bench.client.call("getDeviceParameters", path={"slavePosition": position}).json()
    return next((p for p in listed if (p["index"], p["subindex"]) == (index, subindex)), None)


def test_write_parameter_writes_the_value_it_read(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    lines = []

    for device in devices:
        position = device["slavePosition"]
        window = _entry(bench, position, 0x6065, 0)
        if window is None or not (window["readable"] and window["writable"]):
            lines.append(f"{device['productName']}: no writable 0x6065:00")
            continue
        path = {"slavePosition": position, "index": 0x6065, "subindex": 0}
        value = bench.client.call("readDeviceParameterValue", path=path).json()["value"]

        written = bench.client.call("writeDeviceParameterValue", path=path, body={"value": value})
        assert written.status_code == 200, written.text
        assert "fieldbus" in server_timing_metrics(written.headers["Server-Timing"])
        assert written.json()["value"] == value, device
        assert written.json()["syncState"] == "synced", device

        helper = bench.client.write_parameter_value(position, Cia402.FOLLOWING_ERROR_WINDOW, value)
        assert helper == value, device
        assert bench.client.read_parameter_value(position, Cia402.FOLLOWING_ERROR_WINDOW) == value
        lines.append(f"{device['productName']}: 0x6065:00 = {value} written back")

    record_property("message", "; ".join(lines))


def test_write_parameter_refuses_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    count = len(bench.description.devices)
    window = {"slavePosition": 2, "index": 0x6065, "subindex": 0}
    device_type = {"slavePosition": 2, "index": 0x1000, "subindex": 0}
    entry = _entry(bench, 2, 0x1000, 0)
    assert entry is not None and entry["readable"] and not entry["writable"], entry
    # -1 is refused below because 0x6065:00 is unsigned.
    assert _entry(bench, 2, 0x6065, 0)["dataTypeName"] == "UNSIGNED32"
    before = bench.client.call(
        "readDeviceParameterValue", path=window, query={"source": "cache"}
    ).json()

    requests = {
        "a position that is not a number": ({**window, "slavePosition": "x"}, {"value": 1}, 400),
        "a body without value": (window, {"val": 1}, 400),
        "a byte above 255": (window, {"value": [300]}, 400),
        "a negative byte": (window, {"value": [-1]}, 400),
        "a byte with a fraction": (window, {"value": [1.5]}, 400),
        "a byte that is a string": (window, {"value": ["a"]}, 400),
        "a value the type cannot hold": (window, {"value": -1}, 400),
        "a read-only entry": (device_type, {"value": 1}, 400),
        "a position with no device": ({**window, "slavePosition": count + 1}, {"value": 1}, 404),
        "an address the device does not have": ({**window, "index": 0x5FFF}, {"value": 1}, 404),
    }
    answers = {
        name: bench.client.call("writeDeviceParameterValue", path=p, body=b, check=False)
        for name, (p, b, _) in requests.items()
    }
    # In INIT the device has no mailbox, so a write is refused. A read-only entry is still 400.
    bench.client.restart(AlState.INIT, positions=[2])
    no_mailbox = bench.client.call(
        "writeDeviceParameterValue", path=window, body={"value": before["value"]}, check=False
    )
    read_only = bench.client.call(
        "writeDeviceParameterValue", path=device_type, body={"value": 1}, check=False
    )
    after = bench.client.call(
        "readDeviceParameterValue", path=window, query={"source": "cache"}
    ).json()

    for name, (_, _, status) in requests.items():
        assert answers[name].status_code == status, (name, answers[name].text)
        assert answers[name].json()["error"], (name, answers[name].text)
    assert "read-only" in answers["a read-only entry"].json()["error"]
    assert no_mailbox.status_code == 409, no_mailbox.text
    assert "INIT" in no_mailbox.json()["error"], no_mailbox.text
    assert read_only.status_code == 400, read_only.text
    assert (after["value"], after["syncState"]) == (before["value"], before["syncState"])
    record_property(
        "message", f"{len(requests)} requests got 400 or 404, INIT got 409 and read-only 400"
    )


def test_read_parameter_values_reads_a_list_from_every_device(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    unknown_device = [len(devices) + 1, *_VENDOR_ID]
    unknown_object = [1, 0x5FFF, 0]
    vendors = [[device["slavePosition"], *_VENDOR_ID] for device in devices]
    # The two bad entries come first, so every good one runs after a failure.
    body = [unknown_device, unknown_object, *vendors]

    response = bench.client.call("readDeviceParameterValues", body=body)
    assert response.status_code == 200, response.text
    assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
    results = response.json()
    assert [[r["slavePosition"], r["index"], r["subindex"]] for r in results] == body
    for refused in results[:2]:
        assert refused["value"] is None and refused["error"], refused
    for device, result in zip(devices, results[2:], strict=True):
        assert (result["value"], result["error"]) == (device["vendorId"], None), result

    helper = bench.client.read_parameter_values(
        [(position, (index, subindex)) for position, index, subindex in body]
    )
    assert helper == results

    # One device without a mailbox fails alone.
    bench.client.restart(AlState.INIT, positions=[2])
    for result in bench.client.call("readDeviceParameterValues", body=vendors).json():
        if result["slavePosition"] == 2:
            assert result["value"] is None and "INIT" in result["error"], result
        else:
            assert result["error"] is None, result

    record_property(
        "message",
        f"0x1018:01 read from {len(devices)} devices in one request; an unknown device, an unknown "
        "object and a device in INIT failed alone",
    )


def test_write_parameter_values_writes_a_list_to_every_device(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    window = Cia402.FOLLOWING_ERROR_WINDOW
    saved = []
    for device in devices:
        entry = _entry(bench, device["slavePosition"], *window)
        if entry is not None and entry["readable"] and entry["writable"]:
            value = bench.client.read_parameter_value(device["slavePosition"], window)
            saved.append((device["slavePosition"], window, value))
    assert saved, "no device has a writable 0x6065:00"
    # One less, so that the value differs and still fits an UNSIGNED32.
    changed = [(position, obj, value - 1 if value else 1) for position, obj, value in saved]
    unknown_device = (len(devices) + 1, window, 1)
    read_only = (1, Profile.DEVICE_TYPE, 1)

    try:
        body = [[position, *obj, value] for position, obj, value in (unknown_device, read_only)]
        body += [[position, *obj, value] for position, obj, value in changed]
        response = bench.client.call("writeDeviceParameterValues", body=body)
        assert response.status_code == 200, response.text
        assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
        results = response.json()
        assert [[r["slavePosition"], r["index"], r["subindex"]] for r in results] == [
            row[:3] for row in body
        ]
        for refused in results[:2]:
            assert refused["via"] is None and refused["error"], refused
        assert "read-only" in results[1]["error"], results[1]
        for result in results[2:]:
            assert (result["via"], result["error"]) == ("sdo", None), result
        # The raw bytes come from the drive, not from a value that the server holds.
        for position, obj, value in changed:
            data = bench.client.read_sdo(position, *obj)
            assert int.from_bytes(data, "little") == value, position
    finally:
        restored = bench.client.write_parameter_values(saved)
    assert all(result["error"] is None for result in restored), restored
    for position, obj, value in saved:
        assert bench.client.read_parameter_value(position, obj) == value, position

    record_property(
        "message", f"0x6065:00 changed and restored on {len(saved)} devices, one request each way"
    )


def test_write_parameter_values_puts_an_output_into_the_process_data(
    bench: Bench, record_property
):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.SAFEOP)
    # A drive acts on its outputs only in OP, and the values written are the ones already held.
    objects = bench.client.call("getProcessImage").json()["outputs"]
    addresses = {(o["slavePosition"], o["index"], o["subindex"]) for o in objects}
    held = []
    for device in bench.client.call("getDevices").json():
        position = device["slavePosition"]
        if (position, *Cia402.CONTROLWORD) in addresses:
            value = bench.client.read_parameter_value(position, Cia402.CONTROLWORD)
            held.append((position, Cia402.CONTROLWORD, value))
    assert held, "no device has the controlword mapped"
    window = (held[0][0], Cia402.FOLLOWING_ERROR_WINDOW)
    assert (window[0], *window[1]) not in addresses, "0x6065:00 is mapped"
    held.append((*window, bench.client.read_parameter_value(*window)))

    results = bench.client.write_parameter_values(held)
    assert [result["error"] for result in results] == [None] * len(held), results
    assert [result["via"] for result in results] == ["pdo"] * (len(held) - 1) + ["sdo"], results
    record_property(
        "message",
        f"{len(held) - 1} controlwords went into the process data and 0x6065:00 out over SDO",
    )


def test_parameter_value_lists_refuse_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    before = bench.client.read_parameter_value(2, Cia402.FOLLOWING_ERROR_WINDOW)
    good = {
        "readDeviceParameterValues": [2, 0x6065, 0],
        "writeDeviceParameterValues": [2, 0x6065, 0, before - 1 if before else 1],
    }
    answers = []
    for operation, row in good.items():
        bodies = {
            "no body": None,
            "an object": {"parameters": [row]},
            "a row that is not an array": [row, 5],
            "a row that is too short": [row, row[:-1]],
            "a row that is too long": [row, [*row, 0]],
            "a negative position": [row, [-1, *row[1:]]],
            "an index above 65535": [row, [2, 0x10000, *row[2:]]],
            "a subindex above 255": [row, [2, 0x6065, 256, *row[3:]]],
            "an index that is a string": [row, [2, "0x6065", *row[2:]]],
        }
        for name, body in bodies.items():
            answers.append((operation, name, bench.client.call(operation, body=body, check=False)))
    after = int.from_bytes(bench.client.read_sdo(2, 0x6065, 0), "little")

    for operation, name, answer in answers:
        assert answer.status_code == 400, (operation, name, answer.text)
        assert answer.json()["error"], (operation, name, answer.text)
    # The good row of each refused body was not written either.
    assert after == before

    bench.client.reset()
    for operation, row in good.items():
        answer = bench.client.call(operation, body=[row], check=False)
        assert answer.status_code == 409, (operation, answer.text)
        assert "no driver is open" in answer.json()["error"], (operation, answer.text)
    record_property(
        "message", f"{len(answers)} bodies got 400 and wrote nothing; no open driver got 409"
    )


def test_read_sdo_returns_the_raw_bytes(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()

    for device in devices:
        position = device["slavePosition"]
        path = {"slavePosition": position, "index": 0x1018, "subindex": 1}
        vendor = device["vendorId"].to_bytes(4, "little")

        read = bench.client.call("readSdo", path=path)
        assert read.status_code == 200, read.text
        assert "fieldbus" in server_timing_metrics(read.headers["Server-Timing"])
        assert bytes(read.json()["data"]) == vendor, device

        hex_path = {"slavePosition": position, "index": "0x1018", "subindex": "0x01"}
        assert bytes(bench.client.call("readSdo", path=hex_path).json()["data"]) == vendor
        assert bench.client.read_sdo(position, 0x1018, 1) == vendor, device

    record_property("message", f"0x1018:01 read as 4 raw bytes on {len(devices)} devices")


def test_read_sdo_refuses_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    count = len(bench.description.devices)
    vendor = {"slavePosition": 2, "index": 0x1018, "subindex": 1}
    requests = {
        "a position that is not a number": ({**vendor, "slavePosition": "x"}, 400),
        "an index that is not a number": ({**vendor, "index": "x"}, 400),
        "a position with no device": ({**vendor, "slavePosition": count + 1}, 404),
        "an address the device does not have": ({**vendor, "index": 0x5FFF}, 500),
    }
    answers = {
        name: bench.client.call("readSdo", path=p, check=False)
        for name, (p, _) in requests.items()
    }
    bench.client.restart(AlState.INIT, positions=[2])
    no_mailbox = bench.client.call("readSdo", path=vendor, check=False)

    for name, (_, status) in requests.items():
        assert answers[name].status_code == status, (name, answers[name].text)
        assert answers[name].json()["error"], (name, answers[name].text)
    assert no_mailbox.status_code == 409, no_mailbox.text
    assert "INIT" in no_mailbox.json()["error"], no_mailbox.text
    record_property("message", f"{len(requests)} requests got 400, 404 or 500, and INIT got 409")


def test_write_sdo_writes_the_bytes_it_read(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    lines = []

    for device in devices:
        position = device["slavePosition"]
        window = _entry(bench, position, 0x6065, 0)
        if window is None or not (window["readable"] and window["writable"]):
            lines.append(f"{device['productName']}: no writable 0x6065:00")
            continue
        path = {"slavePosition": position, "index": 0x6065, "subindex": 0}
        value = bench.client.call("readDeviceParameterValue", path=path).json()["value"]
        data = list(bench.client.read_sdo(position, 0x6065, 0))

        written = bench.client.call("writeSdo", path=path, body={"data": data})
        assert written.status_code == 200, written.text
        assert "fieldbus" in server_timing_metrics(written.headers["Server-Timing"])
        assert written.json() == {"ok": True}, device
        # The cache does not take the bytes, so a synced value turns stale and keeps its value.
        cached = _entry(bench, position, 0x6065, 0)
        assert (cached["value"], cached["syncState"]) == (value, "stale"), cached

        bench.client.write_sdo(position, 0x6065, 0, bytes(data))
        assert list(bench.client.read_sdo(position, 0x6065, 0)) == data, device
        read = bench.client.call("readDeviceParameterValue", path=path).json()
        assert (read["value"], read["syncState"]) == (value, "synced"), read
        lines.append(f"{device['productName']}: 0x6065:00 = {data} written back")

    record_property("message", "; ".join(lines))


def test_write_sdo_refuses_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    count = len(bench.description.devices)
    window = {"slavePosition": 2, "index": 0x6065, "subindex": 0}
    data = list(bench.client.read_sdo(2, 0x6065, 0))
    requests = {
        "a position that is not a number": ({**window, "slavePosition": "x"}, {"data": data}, 400),
        "a body without data": (window, {"bytes": data}, 400),
        "a byte above 255": (window, {"data": [300]}, 400),
        "a byte with a fraction": (window, {"data": [1.5]}, 400),
        "a position with no device": ({**window, "slavePosition": count + 1}, {"data": data}, 404),
        "an address the device does not have": ({**window, "index": 0x5FFF}, {"data": [0]}, 500),
    }
    answers = {
        name: bench.client.call("writeSdo", path=p, body=b, check=False)
        for name, (p, b, _) in requests.items()
    }
    bench.client.call("readDeviceParameterValue", path=window)
    before = bench.client.call(
        "readDeviceParameterValue", path=window, query={"source": "cache"}
    ).json()
    # In INIT the device has no mailbox, so nothing is written and the cache stays as it was.
    bench.client.restart(AlState.INIT, positions=[2])
    no_mailbox = bench.client.call("writeSdo", path=window, body={"data": data}, check=False)
    after = bench.client.call(
        "readDeviceParameterValue", path=window, query={"source": "cache"}
    ).json()

    for name, (_, _, status) in requests.items():
        assert answers[name].status_code == status, (name, answers[name].text)
        assert answers[name].json()["error"], (name, answers[name].text)
    assert no_mailbox.status_code == 409, no_mailbox.text
    assert "INIT" in no_mailbox.json()["error"], no_mailbox.text
    assert (after["value"], after["syncState"]) == (before["value"], before["syncState"])
    record_property("message", f"{len(requests)} requests got 400, 404 or 500, and INIT got 409")


_CACHE_ENTRY_FIELDS = {
    "id",
    "fileName",
    "vendorId",
    "productCode",
    "firmwareVersion",
    "parameterCount",
    "sizeBytes",
}


def test_list_parameter_cache_files_lists_a_file_per_device(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    counts = {}
    for device in devices:
        position = device["slavePosition"]
        listed, _ = _initialize(bench, {"slavePosition": position}, read_values=False)
        version = bench.client.read_parameter_value(position, Profile.MANUFACTURER_SOFTWARE_VERSION)
        counts[position] = (version, len(listed))

    response = bench.client.call("listParameterCacheFiles")
    assert response.status_code == 200, response.text
    assert "fieldbus" not in server_timing_metrics(response.headers["Server-Timing"])
    entries = response.json()
    ids = [entry["id"] for entry in entries]
    assert ids == sorted(ids), ids
    assert len(set(ids)) == len(ids), ids
    for entry in entries:
        assert set(entry) == _CACHE_ENTRY_FIELDS, entry
        assert entry["sizeBytes"] > 0, entry
        # Every listed id reaches its file.
        read = bench.client.call("getParameterCacheFile", path={"id": entry["id"]})
        assert read.status_code == 200, (entry, read.text)
    for device in devices:
        version, count = counts[device["slavePosition"]]
        entry = _cache_entry(bench, device, version)
        assert entry is not None, (device, version)
        assert entry["parameterCount"] == count, (entry, count)
    assert bench.client.list_parameter_cache_files() == entries

    # The list does not need the bus.
    bench.client.reset()
    assert bench.client.list_parameter_cache_files() == entries
    record_property(
        "message", f"{len(entries)} cache files, sorted by id; one per device for {len(devices)}"
    )


def test_get_parameter_cache_file_returns_the_file(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    for device in bench.client.call("getDevices").json():
        _initialize(bench, {"slavePosition": device["slavePosition"]}, read_values=False)
    files = bench.client.list_parameter_cache_files()
    assert files, "the parameter cache is empty"

    for listed in files:
        response = bench.client.call("getParameterCacheFile", path={"id": listed["id"]})
        assert response.status_code == 200, (listed, response.text)
        assert response.headers["Content-Type"].startswith("application/json"), response.headers
        assert "fieldbus" not in server_timing_metrics(response.headers["Server-Timing"])
        assert len(response.content) == listed["sizeBytes"], listed
        content = response.json()
        header = {key: content[key] for key in ("vendorId", "productCode", "firmwareVersion")}
        assert header == {key: listed[key] for key in header}, (header, listed)
        assert isinstance(content["formatVersion"], int), content["formatVersion"]
        assert len(content["parameters"]) == listed["parameterCount"], listed
        assert all("value" not in p for p in content["parameters"]), listed

        assert bench.client.read_parameter_cache_file(listed["id"]) == content
        raw = bench.client.read_parameter_cache_file(listed["id"], format="bytes")
        assert raw == response.content, listed

    record_property("message", f"{len(files)} cache files read, each the same as its list item")


def test_get_parameter_cache_file_refuses_a_bad_id(bench: Bench, record_property):
    requests = {
        "an id of the wrong form": ("not-an-id", "invalid cache id"),
        "an id with no file": ("000022d2-00000000-v0.0.0-none", "no cache file"),
    }
    answers = {
        name: bench.client.call("getParameterCacheFile", path={"id": id}, check=False)
        for name, (id, _) in requests.items()
    }
    for name, (_, reason) in requests.items():
        assert answers[name].status_code == 404, (name, answers[name].text)
        assert reason in answers[name].json()["error"], (name, answers[name].text)
    record_property("message", f"{len(requests)} ids got 404 with the reason")


def test_delete_parameter_cache_file_deletes_the_file(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    device = bench.client.call("getDevices").json()[0]
    position = device["slavePosition"]
    path = {"slavePosition": position}
    listed, _ = _initialize(bench, path, read_values=False)
    version = bench.client.read_parameter_value(position, Profile.MANUFACTURER_SOFTWARE_VERSION)
    entry = _cache_entry(bench, device, version)
    assert entry, f"device {position} has no cache file"
    id = {"id": entry["id"]}

    response = bench.client.call("deleteParameterCacheFile", path=id)
    assert response.status_code == 204, response.text
    assert "fieldbus" not in server_timing_metrics(response.headers["Server-Timing"])
    assert _cache_entry(bench, device, version) is None, entry
    for operation in ["getParameterCacheFile", "deleteParameterCacheFile"]:
        gone = bench.client.call(operation, path=id, check=False)
        assert gone.status_code == 404, (operation, gone.text)
        assert "no cache file" in gone.json()["error"], (operation, gone.text)

    # The device keeps the list it has. The next read of the dictionary writes the file again.
    kept = bench.client.call("getDeviceParameters", path=path)
    assert kept.status_code == 200, kept.text
    assert len(kept.json()) == len(listed), device
    _initialize(bench, path, read_values=False)
    written = _cache_entry(bench, device, version)
    assert written, f"device {position}: the read wrote no cache file"
    assert {k: v for k, v in written.items() if k != "sizeBytes"} == {
        k: v for k, v in entry.items() if k != "sizeBytes"
    }, (written, entry)

    bad = bench.client.call("deleteParameterCacheFile", path={"id": "not-an-id"}, check=False)
    assert bad.status_code == 404, bad.text
    assert "invalid cache id" in bad.json()["error"], bad.text
    record_property(
        "message", f"device {position}: deleted {entry['id']}, kept its list, wrote it again"
    )


def test_get_object_data_types_names_every_declared_type(bench: Bench, record_property):
    response = bench.client.call("getObjectDataTypes")
    assert response.status_code == 200, response.text
    assert "fieldbus" not in server_timing_metrics(response.headers["Server-Timing"])
    types = response.json()
    codes = [t["code"] for t in types]
    assert codes == sorted(set(codes)), codes
    for t in types:
        assert set(t) == {"code", "name", "bitSize"}, t
    names = {t["code"]: t["name"] for t in types}
    assert names[0x000B] == "UNICODE_STRING", names[0x000B]
    assert names[0x0268] == "WSTRING", names[0x0268]

    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    used = set()
    # The first object of each device that declares a code the list does not hold.
    unknown = {}
    for device in devices:
        position = device["slavePosition"]
        listed, _ = _initialize(bench, {"slavePosition": position}, False)
        for p in listed:
            expected = names.get(p["dataType"], "UNKNOWN")
            assert p["dataTypeName"] == expected, (position, p)
            used.add(p["dataType"])
            if p["dataType"] not in names:
                unknown.setdefault((p["dataType"], position), p)
    lines = [
        f"0x{code:04X} device {position}: 0x{p['index']:04X}:{p['subindex']:02X} {p['name']!r},"
        f" {p['bitLength']} bits, objectCode {p['objectCode']}"
        for (code, position), p in sorted(unknown.items())
    ]
    record_property(
        "message",
        f"{len(types)} types; {len(devices)} devices declare {len(used)} of them"
        + (". Unknown: " + "; ".join(lines) if lines else ""),
    )


def test_get_sdo_abort_codes_explains_a_refused_read(bench: Bench, record_property):
    response = bench.client.call("getSdoAbortCodes")
    assert response.status_code == 200, response.text
    assert "fieldbus" not in server_timing_metrics(response.headers["Server-Timing"])
    aborts = response.json()
    codes = [a["code"] for a in aborts]
    assert codes == sorted(set(codes)), codes
    for a in aborts:
        assert set(a) == {"code", "description"}, a
        assert a["description"], a
    descriptions = {a["code"]: a["description"] for a in aborts}

    # A read of an object the device does not have carries the code and the description of the
    # list in its error.
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    missing = {"slavePosition": 2, "index": 0x5FFF, "subindex": 0}
    read = bench.client.call("readSdo", path=missing, check=False)
    assert read.status_code == 500, read.text
    error = read.json()["error"]
    assert "SDO abort 0x06020000" in error, error
    assert descriptions[0x06020000] in error, error
    record_property("message", f"{len(aborts)} abort codes; the refused read says: {error}")
