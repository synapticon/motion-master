"""Test the PDO mapping, the process image built from it, the game loop and the recorder dumps."""

from __future__ import annotations

import posixpath
import struct
import time

from motion_master_client import AlState

from bench import Bench, server_timing_metrics

# The PDO assignment object of each direction: the PDOs that the device exchanges.
_ASSIGNMENT = {"outputs": 0x1C12, "inputs": 0x1C13}

# A SOMANET dictionary names these indices, or 0, for the padding in a PDO.
_PADDING = {0, 0x2001, 0x2007}

# How long the first cycles of a new image can take to answer.
_HEALTHY_TIMEOUT_SECONDS = 2.0

# How long the game loop runs with a new period before the test counts its cycles.
_GAME_LOOP_WINDOW_SECONDS = 1.0

# How long the span of a recorder dump is.
_DUMP_SPAN_SECONDS = 0.5

# The fixed start of a .mmpd file, and the start of each of its rows before the process image. The
# layout is in libs/node/process_data_dump.h.
_MMPD_PREFIX = struct.Struct("<4sHHQQIIIQQ")
_MMPD_ROW = struct.Struct("<QQii")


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


def test_write_pdo_mapping_writes_a_change_and_the_original(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    originals = {}
    lines = []

    for device in devices:
        path = {"slavePosition": device["slavePosition"]}
        original = bench.client.call("getDevicePdoMapping", path=path).json()
        originals[device["slavePosition"]] = original
        # Without the last input PDO that maps something. No other offset changes, so the answer
        # must equal the request. The server ignores the fields that only an answer has.
        dropped = [pdo["pdoIndex"] for pdo in original["inputs"] if pdo["entries"]][-1]
        inputs = [pdo for pdo in original["inputs"] if pdo["pdoIndex"] != dropped]
        changed = {**original, "inputs": inputs}

        written = bench.client.call("writeDevicePdoMapping", path=path, body=changed, check=False)
        read = bench.client.call("getDevicePdoMapping", path=path, check=False)
        restored = bench.client.call("writeDevicePdoMapping", path=path, body=original, check=False)
        assert written.status_code == 200, (device, written.text)
        assert "fieldbus" in server_timing_metrics(written.headers["Server-Timing"])
        assert written.json() == changed, device
        assert read.json() == changed, device
        assert restored.status_code == 200, (device, restored.text)
        assert restored.json() == original, device
        lines.append(f"{device['productName']}: 0x{dropped:04X} taken out and put back")

    # The step to SAFEOP is where a device checks the mapping against its Sync Managers.
    bench.client.ensure_state(AlState.SAFEOP)
    for position, original in originals.items():
        path = {"slavePosition": position}
        assert bench.client.call("getDevicePdoMapping", path=path).json() == original, position
    record_property("message", "; ".join(lines))


def test_write_pdo_mapping_refuses_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    count = len(bench.description.devices)
    path = {"slavePosition": 2}
    original = bench.client.call("getDevicePdoMapping", path=path).json()

    def one_output(pdo_index: int, index: int) -> dict:
        entry = {"index": index, "subindex": 0, "bitLength": 16}
        return {"outputs": [{"pdoIndex": pdo_index, "entries": [entry]}], "inputs": []}

    # Nothing is written for any of these.
    requests = {
        "a position that is not a number": ("x", original, 400),
        "a body without inputs": (2, {"outputs": []}, 400),
        "an index that is no PDO": (2, one_output(0x607A, 0x6040), 400),
        "an input PDO in the outputs": (2, one_output(0x1A00, 0x6040), 400),
        "a position with no device": (count + 1, original, 404),
    }
    answers = {
        name: bench.client.call(
            "writeDevicePdoMapping", path={"slavePosition": p}, body=body, check=False
        )
        for name, (p, body, _) in requests.items()
    }
    unchanged = bench.client.call("getDevicePdoMapping", path=path).json()
    # The entries of the safety PDO 0x1700 of device 2 are fixed, so the drive keeps them.
    failed = bench.client.call(
        "writeDevicePdoMapping", path=path, body=one_output(0x1700, 0x6040), check=False
    )
    restored = bench.client.call("writeDevicePdoMapping", path=path, body=original, check=False)
    wrong_state = {}
    for state in [AlState.INIT, AlState.SAFEOP]:
        bench.client.restart(state, positions=[2])
        wrong_state[state.name] = bench.client.call(
            "writeDevicePdoMapping", path=path, body=original, check=False
        )
    after = bench.client.call("getDevicePdoMapping", path=path).json()

    for name, (_, _, status) in requests.items():
        assert answers[name].status_code == status, (name, answers[name].text)
        assert answers[name].json()["error"], (name, answers[name].text)
    assert unchanged == original
    assert failed.status_code == 500, failed.text
    assert "0x1700" in failed.json()["error"], failed.text
    assert restored.status_code == 200, restored.text
    assert restored.json() == original
    for state, answer in wrong_state.items():
        assert answer.status_code == 409, (state, answer.text)
        assert state in answer.json()["error"], (state, answer.text)
    assert after == original
    record_property(
        "message",
        f"{len(requests)} requests got 400 or 404, INIT and SAFEOP got 409; "
        f"the failed write says: {failed.json()['error']}",
    )


def _process_image(bench: Bench) -> dict:
    return bench.client.call("getProcessImage").json()


def _expected_layout(mappings: dict[int, dict], direction: str) -> tuple[list[tuple], int]:
    """The objects and the size in bytes that the PDO mappings give for one direction.

    The devices follow each other in bus order, and each starts at a full byte.
    """
    objects = []
    size = 0
    for position, mapping in sorted(mappings.items()):
        entries = _entries(mapping, direction)
        objects += [
            (position, e["index"], e["subindex"], size * 8 + e["bitOffset"], e["bitLength"])
            for e in entries
            if e["index"] not in _PADDING
        ]
        size += (sum(e["bitLength"] for e in entries) + 7) // 8
    return objects, size


def test_process_image_follows_the_pdo_mappings(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    positions = [device["slavePosition"] for device in bench.client.call("getDevices").json()]
    mappings = {
        position: bench.client.call(
            "getDevicePdoMapping", path={"slavePosition": position}
        ).json()
        for position in positions
    }

    # Nothing was mapped since the scan.
    scanned = _process_image(bench)
    assert not scanned["configured"] and not scanned["healthy"], scanned
    assert (scanned["expectedWkc"], scanned["lastWkc"], scanned["generations"]) == (0, 0, 0)
    assert (scanned["outputs"], scanned["inputs"]) == ([], [])

    bench.client.ensure_state(AlState.SAFEOP)
    deadline = time.monotonic() + _HEALTHY_TIMEOUT_SECONDS
    live = _process_image(bench)
    while not live["healthy"] and time.monotonic() < deadline:
        time.sleep(0.05)
        live = _process_image(bench)
    assert live["configured"] and live["healthy"], (live["lastWkc"], live["expectedWkc"])
    # Each device of the bench maps outputs, which count 2, and inputs, which count 1.
    assert live["expectedWkc"] == live["lastWkc"] == 3 * len(positions)
    assert live["generations"] == 1
    for direction, size_field in [("outputs", "outputBytes"), ("inputs", "inputBytes")]:
        objects, size = _expected_layout(mappings, direction)
        listed = [
            (o["slavePosition"], o["index"], o["subindex"], o["bitOffset"], o["bitLength"])
            for o in live[direction]
        ]
        assert listed == objects, direction
        assert live[size_field] == size, direction

    # The layout stays readable after the last device left SAFEOP. The way down goes through INIT.
    bench.client.restart(AlState.PREOP)
    idle = _process_image(bench)
    assert not idle["configured"] and not idle["healthy"], idle
    assert idle["expectedWkc"] == 0
    for field in ["generations", "outputBytes", "inputBytes", "outputs", "inputs"]:
        assert idle[field] == live[field], field

    bench.client.reset()
    closed = _process_image(bench)
    # Every count is 0, both flags are false and both lists are empty.
    assert not any(closed.values()), closed
    record_property(
        "message",
        f"{live['outputBytes']} output bytes with {len(live['outputs'])} objects, "
        f"{live['inputBytes']} input bytes with {len(live['inputs'])} objects, "
        f"working counter {live['lastWkc']} of {live['expectedWkc']}, "
        f"{live['shortWkcCycles']} short cycles",
    )


def _elapsed_cycles(health: dict) -> int:
    """The periods that passed since the counters started, whether the loop ran or skipped them."""
    return health["executedCycles"] + health["skippedCycles"]


def test_game_loop_counts_from_a_change_of_its_period(bench: Bench, record_property):
    # With no driver open, no device can miss process data while the period changes.
    bench.client.reset()
    before = bench.client.call("getGameLoop").json()
    period = before["periodUs"]
    new_period = 2 * period
    try:
        changed = bench.client.call("setGameLoopPeriod", body={"periodUs": new_period}).json()
        first = bench.client.call("getGameLoop").json()
        time.sleep(_GAME_LOOP_WINDOW_SECONDS)
        second = bench.client.call("getGameLoop").json()
        same = bench.client.call("setGameLoopPeriod", body={"periodUs": new_period}).json()
    finally:
        restored = bench.client.call("setGameLoopPeriod", body={"periodUs": period}).json()

    assert changed["periodUs"] == new_period, changed
    assert changed["targetHz"] == 1e6 / new_period, changed
    # The answer comes right after the loop applied the period, so it holds few cycles.
    assert _elapsed_cycles(changed) * new_period < 100_000, changed
    cycles = _elapsed_cycles(second) - _elapsed_cycles(first)
    expected = (second["timestampUs"] - first["timestampUs"]) / new_period
    assert abs(cycles - expected) <= 0.05 * expected, (cycles, expected)
    # The period that the loop already runs with keeps the counters.
    assert same["periodUs"] == new_period, same
    assert _elapsed_cycles(same) >= _elapsed_cycles(second), (second, same)
    assert restored["periodUs"] == period, restored
    record_property(
        "message",
        f"{period} us to {new_period} us and back: {cycles} cycles where {expected:.0f} fit, "
        f"{second['skippedCycles']} of them skipped; SCHED_FIFO {before['schedFifo']}",
    )


def test_game_loop_refuses_a_bad_period(bench: Bench, record_property):
    before = bench.client.call("getGameLoop").json()
    bodies = [
        {},
        {"periodUs": "2000"},
        {"periodUs": 0},
        {"periodUs": -1},
        {"periodUs": 1.5},
        {"periodUs": 1_000_001},
        # Does not fit a uint32. Without a range check it would set 5 us.
        {"periodUs": 2**32 + 5},
    ]
    try:
        answers = [
            bench.client.call("setGameLoopPeriod", body=body, check=False) for body in bodies
        ]
        after = bench.client.call("getGameLoop").json()
    finally:
        bench.client.call("setGameLoopPeriod", body={"periodUs": before["periodUs"]})

    for body, answer in zip(bodies, answers, strict=True):
        assert answer.status_code == 400, (body, answer.text)
        assert "periodUs" in answer.json()["error"], (body, answer.text)
    assert after["periodUs"] == before["periodUs"], after
    # A change of the period would have started the counters again.
    assert _elapsed_cycles(after) >= _elapsed_cycles(before), (before, after)
    record_property("message", f"{len(bodies)} bodies got 400 and the period stayed")


def _dump_rows(data: bytes) -> tuple[dict, list[tuple[int, int, int, int]]]:
    """Return the prefix of a .mmpd file, and (sequence, timestampNs, wkc, expectedWkc) per row."""
    magic, version, flags, start, count, inputs, outputs, devices, span_from, span_to = (
        _MMPD_PREFIX.unpack_from(data)
    )
    assert (magic, version) == (b"MMPD", 3)
    stride = _MMPD_ROW.size + inputs + outputs
    # The rows end the file, so their start needs no walk through the device table.
    first = len(data) - count * stride
    rows = [_MMPD_ROW.unpack_from(data, first + i * stride) for i in range(count)]
    prefix = {
        "flags": flags,
        "startSequence": start,
        "rowCount": count,
        "inputBytes": inputs,
        "outputBytes": outputs,
        "deviceCount": devices,
        "spanFromNs": span_from,
        "spanToNs": span_to,
    }
    return prefix, rows


def test_process_data_dump_holds_the_cycles_between_two_marks(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.SAFEOP)
    deadline = time.monotonic() + _HEALTHY_TIMEOUT_SECONDS
    image = _process_image(bench)
    while not image["healthy"] and time.monotonic() < deadline:
        time.sleep(0.05)
        image = _process_image(bench)
    assert image["healthy"], (image["lastWkc"], image["expectedWkc"])
    period = bench.client.call("getGameLoop").json()["periodUs"]
    device_count = len(bench.client.call("getDevices").json())

    from_us = bench.client.process_data_mark()
    time.sleep(_DUMP_SPAN_SECONDS)
    to_us = bench.client.process_data_mark()
    short_cycles = _process_image(bench)["shortWkcCycles"] - image["shortWkcCycles"]

    span = {"from": from_us, "to": to_us}
    data = bench.client.process_data_dump(from_us=from_us, to_us=to_us)
    prefix, rows = _dump_rows(data)
    assert prefix["flags"] == 0, prefix
    assert (prefix["spanFromNs"], prefix["spanToNs"]) == (from_us * 1000, to_us * 1000 + 999)
    assert prefix["inputBytes"] == image["inputBytes"], prefix
    assert prefix["outputBytes"] == image["outputBytes"], prefix
    assert prefix["deviceCount"] == device_count, prefix
    expected_rows = (to_us - from_us) / period
    assert abs(len(rows) - expected_rows) <= 0.05 * expected_rows, (len(rows), expected_rows)
    # Every cycle of the span is there once, in order, and none from outside it.
    first = prefix["startSequence"]
    assert [row[0] for row in rows] == list(range(first, first + len(rows)))
    assert from_us * 1000 <= rows[0][1] and rows[-1][1] <= to_us * 1000 + 999
    assert {row[3] for row in rows} == {image["expectedWkc"]}
    assert sum(wkc < expected for _, _, wkc, expected in rows) <= short_cycles

    # The files hold the same bytes, and two in a row get two names.
    root = bench.client.list_user_cache_files()["root"]
    saved = []
    try:
        for _ in range(2):
            answer = bench.client.call("dumpProcessData", query=span).json()
            saved.append(posixpath.relpath(answer["path"], root))
            assert (answer["rows"], answer["incompleteStart"]) == (len(rows), False), answer
        assert len(set(saved)) == 2, saved
        for path in saved:
            assert bench.client.read_user_cache_file(path) == data, path
    finally:
        for path in set(saved):
            bench.client.remove_user_cache_file(path)

    # The span stays readable after the devices left SAFEOP.
    bench.client.restart(AlState.PREOP)
    assert bench.client.process_data_dump(from_us=from_us, to_us=to_us) == data
    record_property(
        "message",
        f"{len(rows)} cycles in {(to_us - from_us) / 1000:.0f} ms, {len(data)} bytes, "
        f"{short_cycles} short cycles",
    )


def test_process_data_dump_refusals(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.SAFEOP)
    # The first cycle can take a moment. After it, only the span decides.
    time.sleep(0.1)
    now = bench.client.call("getProcessDataMark").json()["timestampUs"]
    bad = [
        {"from": "yesterday"},
        {"from": -1},
        {"to": 1.5},
        {"from": 2**64},
        {"from": now, "to": now - 1},
    ]
    operations = ["streamProcessDataDump", "dumpProcessData"]
    for operation in operations:
        for query in bad:
            answer = bench.client.call(operation, query=query, check=False)
            assert answer.status_code == 400, (operation, query, answer.text[:200])
        later = {"from": now + 3_600_000_000}
        answer = bench.client.call(operation, query=later, check=False)
        assert answer.status_code == 409, (operation, answer.text[:200])
        assert "no cycle in the span" in answer.json()["error"], operation

    bench.client.reset()
    for operation in operations:
        answer = bench.client.call(operation, check=False)
        assert answer.status_code == 409, (operation, answer.text[:200])
        assert "no process image" in answer.json()["error"], operation
    record_property(
        "message",
        f"{len(bad)} spans got 400 from both operations; a span in the future and a server with no "
        "process image got 409",
    )


def _watchdog(bench: Bench, position: int) -> dict:
    response = bench.client.call("getProcessDataWatchdog", path={"slavePosition": position})
    assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
    return response.json()


def _set_watchdog(bench: Bench, position: int, timeout_ms: float) -> dict:
    response = bench.client.call(
        "setProcessDataWatchdog", path={"slavePosition": position}, body={"timeoutMs": timeout_ms}
    )
    assert "fieldbus" in server_timing_metrics(response.headers["Server-Timing"])
    return response.json()


def test_watchdog_keeps_a_new_timeout_over_a_rescan(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    devices = bench.client.call("getDevices").json()
    before = {d["slavePosition"]: _watchdog(bench, d["slavePosition"]) for d in devices}

    try:
        programmed = {}
        for position, watchdog in before.items():
            tick_ms = 40e-6 * (watchdog["divider"] + 2)
            assert abs(watchdog["timeoutMs"] - watchdog["ticks"] * tick_ms) < 1e-6, watchdog
            # Between two ticks, so that the answer shows the rounding.
            ticks = watchdog["ticks"] + 500
            programmed[position] = _set_watchdog(bench, position, (ticks + 0.3) * tick_ms)
            assert programmed[position]["ticks"] == ticks, programmed[position]
            assert programmed[position]["enabled"], programmed[position]
            assert _watchdog(bench, position)["ticks"] == ticks, position

        bench.client.scan()
        for position, watchdog in programmed.items():
            assert _watchdog(bench, position)["ticks"] == watchdog["ticks"], position

        for position in before:
            _set_watchdog(bench, position, 0)
            disabled = _watchdog(bench, position)
            assert (disabled["enabled"], disabled["running"]) == (False, False), disabled
            assert (disabled["ticks"], disabled["timeoutMs"]) == (0, 0), disabled
    finally:
        for position, watchdog in before.items():
            _set_watchdog(bench, position, watchdog["timeoutMs"])

    # In OP the outputs arrive every cycle, so an enabled watchdog runs.
    bench.client.restart(AlState.OP)
    for position, watchdog in before.items():
        after = _watchdog(bench, position)
        assert after["ticks"] == watchdog["ticks"], position
        assert after["running"] == watchdog["enabled"], after
    record_property(
        "message",
        "timeout changed, kept over a rescan, disabled and restored: "
        + ", ".join(f"device {p}: {w['timeoutMs']:g} ms" for p, w in before.items()),
    )


def test_watchdog_refuses_a_bad_request(bench: Bench, record_property):
    bench.client.reset()
    bench.client.init()
    bench.client.restart(AlState.PREOP)
    before = _watchdog(bench, 1)
    longest_ms = 65535 * 40e-6 * (before["divider"] + 2)
    bodies = [
        None,
        {},
        {"timeoutMs": "100"},
        {"timeoutMs": -1},
        {"timeoutMs": 2**31},
        # The device cannot hold it, which the server knows only from the device.
        {"timeoutMs": longest_ms * 1.01},
    ]
    answers = [
        bench.client.call(
            "setProcessDataWatchdog", path={"slavePosition": 1}, body=body, check=False
        )
        for body in bodies
    ]
    after = _watchdog(bench, 1)
    for body, answer in zip(bodies, answers, strict=True):
        assert answer.status_code == 400, (body, answer.text)
        assert answer.json()["error"], (body, answer.text)
    assert f"{longest_ms:g}" in answers[-1].json()["error"], answers[-1].text
    assert after["ticks"] == before["ticks"]

    unknown = {"slavePosition": len(bench.client.call("getDevices").json()) + 1}
    for operation, body in (
        ("getProcessDataWatchdog", None),
        ("setProcessDataWatchdog", {"timeoutMs": 100}),
    ):
        answer = bench.client.call(operation, path=unknown, body=body, check=False)
        assert answer.status_code == 404, (operation, answer.text)
    record_property(
        "message",
        f"{len(bodies)} bodies got 400 and wrote nothing, the longest timeout is {longest_ms:g} ms; "
        "an unknown device got 404",
    )
