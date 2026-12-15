"""Open the driver, scan the bus, and change the AL state of the devices."""

from __future__ import annotations

import time

from motion_master_client import AlState

from bench import Bench, server_timing_metrics


def _found(names: list[str]) -> str:
    return f"found {len(names)} devices: {', '.join(names)}"


def test_init_opens_the_driver_once(bench: Bench, record_property):
    bench.client.reset()
    body = {"driver": "soem", "networkAdapter": bench.description.network_adapter}

    first = bench.client.call("init", body=body, check=False)
    second = bench.client.call("init", body=body, check=False)

    assert first.status_code == 200, first.text
    assert first.json() == {"ok": True}
    assert "fieldbus" in server_timing_metrics(first.headers["Server-Timing"])
    assert second.status_code == 409, second.text
    assert "reset" in second.json()["error"], second.text
    record_property("message", "the first init answered 200, the second 409")


def test_init_refuses_a_body_that_breaks_a_rule(bench: Bench, record_property):
    bench.client.reset()
    bodies = {
        "not an object": ["soem"],
        "unknown driver": {"driver": "igh"},
        "soem without a network adapter": {"driver": "soem"},
        "spoe without an address": {"driver": "spoe"},
    }

    answers = {name: bench.client.call("init", body=b, check=False) for name, b in bodies.items()}

    for name, response in answers.items():
        assert response.status_code == 400, (name, response.text)
        assert response.json()["error"], (name, response.text)
    # A refused body opens no driver, so the next init with a good body succeeds.
    body = {"driver": "soem", "networkAdapter": bench.description.network_adapter}
    assert bench.client.call("init", body=body, check=False).status_code == 200
    record_property("message", f"{len(bodies)} bodies answered 400")


def test_reset_closes_the_driver_and_forgets_the_devices(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.scan()

    first = bench.client.call("reset", check=False)
    devices = bench.client.call("getDevices").json()
    status = bench.client.call("getScanStatus", check=False)
    # No driver is open now, and a reset asks for exactly that, so it succeeds again.
    second = bench.client.call("reset", check=False)

    assert first.status_code == 200, first.text
    assert first.json() == {"ok": True}
    assert "fieldbus" in server_timing_metrics(first.headers["Server-Timing"])
    assert devices == [], devices
    assert status.status_code == 409, status.text
    assert second.status_code == 200, second.text
    record_property("message", "the reset forgot the devices, and a second reset answered 200")


def test_scan_needs_a_driver(bench: Bench, record_property):
    bench.client.reset()

    answers = {op: bench.client.call(op, check=False) for op in ["getScanStatus", "scan"]}

    for op, response in answers.items():
        assert response.status_code == 409, (op, response.text)
        assert "POST /api/init" in response.json()["error"], (op, response.text)
    record_property("message", "without a driver the scan and the scan status answered 409")


def test_scan_status_after_a_scan_needs_no_scan(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.scan()

    response = bench.client.call("getScanStatus", check=False)

    assert response.status_code == 200, response.text
    count = len(bench.description.devices)
    expected = {"required": False, "devicesOnWire": count, "devicesScanned": count}
    assert response.json() == {**expected, "unreachable": []}
    assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
    record_property("message", f"{count} devices on the wire, {count} scanned, no scan required")


def test_scan_finds_the_devices_in_bus_order(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()

    response = bench.client.call("scan", check=False)

    assert response.status_code == 200, response.text
    assert response.json() == {"slaves": len(bench.description.devices)}
    assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
    names = [d["productName"] for d in bench.client.devices()]
    assert names == [d.product_name for d in bench.description.devices]
    record_property("message", _found(names))


def test_devices_lists_every_device_of_the_bench(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.scan()

    response = bench.client.call("getDevices")

    devices = response.json()
    fields = {
        "slavePosition", "name", "productName", "vendorId", "productCode", "revisionNumber",
        "serialNumber", "isCia402", "isSomanet", "parametersUnavailable", "escType",
        "mailboxWriteOnce", "supportsEsc", "supportsLocate",
    }
    for device in devices:
        assert set(device) == fields, device
        # The bench runs SOEM, so every device has an ESC.
        assert device["supportsEsc"], device
    positions = [d["slavePosition"] for d in devices]
    assert positions == [d.position for d in bench.description.devices]
    names = [d["productName"] for d in devices]
    assert names == [d.product_name for d in bench.description.devices]
    assert "fieldbus" not in server_timing_metrics(response.headers["Server-Timing"])
    record_property("message", _found(names))


def test_device_answers_the_entry_of_the_list(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.scan()
    devices = bench.client.call("getDevices").json()

    answers = [bench.client.call("getDevice", path=d.path) for d in bench.description.devices]
    after_last = bench.client.call(
        "getDevice", path={"slavePosition": len(devices) + 1}, check=False
    )
    not_a_number = bench.client.call("getDevice", path={"slavePosition": "abc"}, check=False)

    assert [a.json() for a in answers] == devices
    for answer in answers:
        assert "fieldbus" not in server_timing_metrics(answer.headers["Server-Timing"])
    assert after_last.status_code == 404, after_last.text
    assert after_last.json()["error"], after_last.text
    assert not_a_number.status_code == 400, not_a_number.text
    assert not_a_number.json()["error"], not_a_number.text
    record_property("message", f"{len(answers)} devices matched the list, then 404 and 400")


def test_device_states_reads_every_device(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.scan()

    response = bench.client.call("getDeviceStates")
    filtered = bench.client.call("getDeviceStates", query={"positions": "2"})
    malformed = bench.client.call("getDeviceStates", query={"positions": "1,,2"}, check=False)

    states = response.json()
    fields = {"slavePosition", "alStatus", "alState", "error", "alStatusCode", "reachability"}
    for state in states:
        assert set(state) == fields, state
        assert state["reachability"] == "answering", state
    assert [s["slavePosition"] for s in states] == [d.position for d in bench.description.devices]
    assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
    assert [s["slavePosition"] for s in filtered.json()] == [2]
    assert malformed.status_code == 400, malformed.text
    record_property("message", f"{len(states)} devices answered, the filter kept device 2")


def test_scan_after_a_power_cycle_finds_the_devices_again(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.scan()

    bench.psu.cycle()
    # The drives restart with no station address, so the last scan is wrong until a new one.
    bench.wait_for_devices_on_wire()
    status = bench.client.call("getScanStatus").json()
    found = bench.client.scan()

    assert status["required"], status
    assert found == len(bench.description.devices)
    names = [d["productName"] for d in bench.client.devices()]
    assert names == [d.product_name for d in bench.description.devices]
    record_property("message", f"the server asked for a new scan; {_found(names)}")


def test_pre_op_reads_the_object_dictionary_of_every_device(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()

    # Through INIT, because a step down to PREOP is not the transition this test is about.
    bench.client.restart(AlState.PREOP)

    states = bench.client.call("getDeviceStates").json()
    assert [d["alState"] for d in states] == [AlState.PREOP] * len(bench.description.devices)
    counts = []
    for device in bench.description.devices:
        parameters = bench.client.parameters(device.position)
        assert parameters, f"device {device.position} has no parameters"
        counts.append(f"{device.position}: {len(parameters)}")
    record_property("message", f"{len(states)} devices in PREOP; parameters {', '.join(counts)}")


def _al_states(bench: Bench) -> list[int]:
    return [d["alState"] for d in bench.client.call("getDeviceStates").json()]


def test_transition_walks_every_device_from_init_to_safe_op(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.INIT)
    count = len(bench.description.devices)
    # Device 2 starts one step ahead, so the walk starts from two states.
    bench.client.call("changeState", body={"state": AlState.PREOP, "positions": [2]})

    # One request. The server walks every device through PREOP to SAFEOP.
    start = time.monotonic()
    climb = bench.client.call("transitionToState", body={"state": AlState.SAFEOP})
    seconds = time.monotonic() - start
    after_climb = _al_states(bench)
    # A drop may skip states, so SAFEOP to INIT is one step for every device.
    drop = bench.client.call("transitionToState", body={"state": AlState.INIT})
    after_drop = _al_states(bench)

    assert climb.json()["ok"], climb.json()
    assert all(d["reached"] for d in climb.json()["devices"]), climb.json()
    assert "fieldbus" in server_timing_metrics(climb.headers["Server-Timing"])
    assert after_climb == [AlState.SAFEOP] * count
    assert drop.json()["ok"], drop.json()
    assert after_drop == [AlState.INIT] * count
    record_property(
        "message",
        f"{count} devices from INIT and PREOP to SAFEOP in {seconds:.1f} s, then back to INIT",
    )


def test_restart_takes_every_device_through_init(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.INIT)
    count = len(bench.description.devices)
    # Device 2 starts in SAFEOP, so the restart must take it down to INIT before the climb.
    bench.client.call("transitionToState", body={"state": AlState.SAFEOP, "positions": [2]})

    response = bench.client.call("restartDevices", body={"state": AlState.PREOP})
    after = _al_states(bench)
    no_state = bench.client.call("restartDevices", body={}, check=False)

    result = response.json()
    assert result["ok"], result
    assert result["step"] == AlState.PREOP, result
    assert all(d["reached"] for d in result["devices"]), result
    assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
    assert after == [AlState.PREOP] * count
    assert no_state.status_code == 400, no_state.text
    record_property("message", f"{count} devices restarted to PREOP; a body without state got 400")


def test_a_single_step_refuses_an_illegal_transition(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.INIT)
    count = len(bench.description.devices)

    # INIT to OP is three transitions, so the single step refuses it and commands nothing.
    illegal = bench.client.call("changeState", body={"state": AlState.OP}, check=False)
    after_illegal = _al_states(bench)
    # A body that breaks a rule answers 400 and commands nothing either.
    bodies = {
        "position above 65535": {"state": AlState.PREOP, "positions": [65537]},
        "position not a number": {"state": AlState.PREOP, "positions": ["a"]},
        "negative timeout": {"state": AlState.PREOP, "timeoutMs": -1},
    }
    refused = {
        name: bench.client.call("changeState", body=b, check=False) for name, b in bodies.items()
    }
    after_refused = _al_states(bench)
    one = bench.client.call("changeState", body={"state": AlState.PREOP, "positions": [2]})
    after_one = _al_states(bench)
    legal = bench.client.call("changeState", body={"state": AlState.PREOP}, check=False)

    assert illegal.status_code == 409, illegal.text
    assert after_illegal == [AlState.INIT] * count
    for name, response in refused.items():
        assert response.status_code == 400, (name, response.text)
    assert after_refused == [AlState.INIT] * count
    assert [d["slavePosition"] for d in one.json()["devices"]] == [2]
    assert after_one == [AlState.PREOP if p == 2 else AlState.INIT for p in range(1, count + 1)]
    assert legal.status_code == 200, legal.text
    assert legal.json()["ok"], legal.json()
    assert all(d["reached"] for d in legal.json()["devices"]), legal.json()
    assert "fieldbus" in server_timing_metrics(legal.headers["Server-Timing"])
    record_property(
        "message",
        f"INIT to {AlState.OP.name} answered 409, {len(bodies)} bad bodies answered 400,"
        f" device 2 alone reached {AlState.PREOP.name}, then every device did",
    )
