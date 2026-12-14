from __future__ import annotations

import logging
import time
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from motion_master_client import MMPD_FLAG_INCOMPLETE_START, AlState, mmpd_flags

import api_coverage
from bench import Bench
from firmware import DEFAULT_FOLDER, install_firmware
from report import append_to_job_summary, test_results_markdown, write_bench_report

# (test, outcome, message) for each test, in the order they ran.
_results: list[tuple[str, str, str]] = []

# The workflow uploads every file in this folder with report.xml.
DUMPS = Path(__file__).resolve().parent / "dumps"
CAPTURES = Path(__file__).resolve().parent / "captures"

log = logging.getLogger(__name__)

# The list needs the spec of the server, and only the client of the bench fetches it.
_NO_SERVER_SPEC = "No test reached the server, so the run has no API coverage."


def pytest_configure(config: pytest.Config) -> None:
    # A copy from an earlier run would give the list the operations of another server.
    api_coverage.SERVED_SPEC.unlink(missing_ok=True)
    api_coverage.install()


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--process-data-dumps",
        action="store_true",
        help="save a process-data dump of each test that asks for one, in dumps/",
    )
    parser.addoption(
        "--packet-captures",
        action="store_true",
        help="save a packet capture of each test that asks for one, in captures/",
    )
    parser.addoption(
        "--firmware-version",
        metavar="VERSION",
        help="install firmware VERSION on each device with a firmwareDescriptor",
    )
    parser.addoption(
        "--firmware-packages",
        type=Path,
        default=DEFAULT_FOLDER,
        metavar="FOLDER",
        help=f"the folder of the firmware packages (default: {DEFAULT_FOLDER})",
    )


@pytest.fixture(scope="session")
def bench(
    record_testsuite_property: Callable[[str, object], None], pytestconfig: pytest.Config
) -> Iterator[Bench]:
    """The bench after a cold start, so that every run starts from drives that just booted.

    The cold start resets the server, cycles the power of the drives, opens the driver, and waits
    until every device is on the wire. The P 1535 cannot report whether its output is on, so only
    a power cycle gives the same start on every run. With --firmware-version, the fixture then
    installs the firmware of each device and cold-starts the bench again. A failed install fails
    every test, because the tests would run on the wrong firmware. Before the first test, the
    fixture writes the bench report to the test-suite properties of report.xml and to the job
    summary. After the last test, passed or failed, it switches the drives off.
    """
    record = record_testsuite_property
    # JUnit counts the setup and the report in the time of the first test, so each one is also
    # recorded alone.
    start = time.monotonic()
    bench = Bench.from_environment()
    try:
        bench.cold_start()
        record("setup.seconds", _seconds_since(start))
        version = pytestconfig.getoption("--firmware-version")
        if version:
            start = time.monotonic()
            folder = pytestconfig.getoption("--firmware-packages")
            install_firmware(bench, version, folder, record)
            record("firmware.seconds", _seconds_since(start))
        start = time.monotonic()
        # The report describes the run, and the tests decide its result. So a report that fails
        # is logged and named in report.xml and the job summary, and the tests still run. The
        # report brings every device to PREOP first, because its reads go over the mailbox.
        try:
            bench.client.ensure_state(AlState.PREOP, exact=True)
            write_bench_report(bench, record)
        except Exception as error:
            log.exception("the bench report failed")
            record("report.error", repr(error))
            append_to_job_summary(f"The bench report failed: `{error!r}`\n\n")
        record("report.seconds", _seconds_since(start))
        yield bench
    finally:
        bench.psu.switch(False)


@pytest.fixture
def process_data_dump(bench: Bench, request: pytest.FixtureRequest) -> Iterator[None]:
    """Save the process data of the test to dumps/<test>.mmpd when the test ends.

    Only with --process-data-dumps, because a dump is large and is needed only to look at a
    failure. A test that asks for this fixture then gets the file also when it fails. The fixture
    takes a mark on the server clock before the test and dumps the cycles from that mark to now,
    so the dump holds this test only, whatever the test does to the server. The teardown runs
    after the finally of the test, so the dump holds the steps that end the test too. A test that
    exchanged no process data gets no file, because the server answers 409. A failed mark or
    fetch is logged and does not change the result of the test.
    """
    if not request.config.getoption("--process-data-dumps"):
        yield
        return
    name = request.node.name
    try:
        mark = bench.client.process_data_mark()
    except Exception:
        log.exception("%s: the process-data mark failed, so there is no dump", name)
        yield
        return
    yield
    try:
        data = bench.client.process_data_dump(from_us=mark)
    except Exception:
        log.exception("%s: the process-data dump failed", name)
        return
    if data is None:
        return
    DUMPS.mkdir(exist_ok=True)
    path = DUMPS / f"{name}.mmpd"
    path.write_bytes(data)
    log.info("%s: saved %s, %d bytes", name, path.relative_to(DUMPS.parent), len(data))
    if mmpd_flags(data) & MMPD_FLAG_INCOMPLETE_START:
        # A reset at the start of the test discards the cycles of the test before it that came
        # after the mark, so this is expected for a test that resets the server.
        log.info("%s: the server no longer held every cycle from the start of the test", name)


def _seconds_since(start: float) -> float:
    return round(time.monotonic() - start, 3)


def pytest_runtest_logreport(report: pytest.TestReport) -> None:
    # A test has one result: the call, or the setup when the setup did not pass, because then
    # no call runs. A failed teardown after a passed call is an error too.
    name = report.nodeid.split("::")[-1]
    if report.when == "call" or (report.when == "setup" and not report.passed):
        outcome = "error" if report.when == "setup" and report.failed else report.outcome
        _results.append((name, outcome, _message(report)))
    elif report.when == "teardown" and report.failed:
        _results.append((name, "error", _message(report)))


def pytest_sessionfinish(session: pytest.Session) -> None:
    append_to_job_summary(test_results_markdown(_results))
    if session.config.option.collectonly:
        return
    if not api_coverage.SERVED_SPEC.exists():
        append_to_job_summary(_NO_SERVER_SPEC + "\n\n")
        return
    all_ids = api_coverage.operation_ids()
    append_to_job_summary(
        api_coverage.coverage_markdown(
            all_ids, api_coverage.called_by_tests, api_coverage.called_by_helpers
        )
    )


def pytest_terminal_summary(
    terminalreporter: pytest.TerminalReporter, config: pytest.Config
) -> None:
    if config.option.collectonly:
        return
    terminalreporter.section("API coverage")
    if not api_coverage.SERVED_SPEC.exists():
        terminalreporter.write_line(_NO_SERVER_SPEC)
        return
    all_ids = api_coverage.operation_ids()
    missing = [i for i in all_ids if i not in api_coverage.called_by_tests]
    terminalreporter.write_line(
        f"{len(all_ids) - len(missing)} of {len(all_ids)} operations are called by a test."
    )
    if missing:
        terminalreporter.write_line("Not called by a test: " + ", ".join(missing))


def _message(report: pytest.TestReport) -> str:
    # A passed test says what it saw, through record_property("message", ...).
    if report.passed:
        return "; ".join(str(v) for k, v in report.user_properties if k == "message")
    crash = getattr(report.longrepr, "reprcrash", None)
    if crash is not None:
        return crash.message
    if isinstance(report.longrepr, tuple):
        return report.longrepr[2]
    return str(report.longrepr).splitlines()[-1]


@pytest.fixture
def packet_capture(bench: Bench, request: pytest.FixtureRequest) -> Iterator[None]:
    """Save the EtherCAT frames of the test to captures/<test>.pcap.

    Only with --packet-captures. The capture starts before the test, on the network adapter of the
    bench description, and runs as a program of its own on the server, so the reset at the start of
    the test is recorded and does not end it. A test that asks for this fixture gets the file also when
    it fails: the teardown runs after the finally of the test. A capture the server refuses to
    start, for example because another one runs, fails the setup of the test with the server's
    reason. A failed stop or download is logged and does not change the result of the test. The
    file is deleted from the user cache of the server once it is saved, so the cache does not grow
    with every run.
    """
    if not request.config.getoption("--packet-captures"):
        yield
        return
    name = request.node.name
    bench.client.start_capture(network_adapter=bench.description.network_adapter)
    try:
        yield
    finally:
        try:
            stopped = bench.client.stop_capture()
            data = bench.client.read_user_cache_file(stopped["path"])
            CAPTURES.mkdir(exist_ok=True)
            path = CAPTURES / f"{name}.pcap"
            path.write_bytes(data)
            bench.client.remove_user_cache_file(stopped["path"])
            log.info("%s: saved %s, %d bytes", name, path.relative_to(CAPTURES.parent), len(data))
        except Exception:
            log.exception("%s: the packet capture failed", name)
