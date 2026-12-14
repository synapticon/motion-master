"""The bench under test: its description, its power supply, and the server that drives it."""

from __future__ import annotations

import os
import time
import tomllib
from dataclasses import dataclass
from pathlib import Path

import requests

from motion_master_client import MotionMasterClient

import api_coverage

_HERE = Path(__file__).resolve().parent


@dataclass(frozen=True)
class BenchDevice:
    """One device of a bench, and the folder that holds its files."""

    position: int
    product_name: str
    folder: Path
    # The descriptor in the name of the firmware package of the device, such as 9501-02 or
    # 9010-05-2423-1. None for a device whose firmware the bench does not install.
    firmware_descriptor: str | None = None

    @property
    def path(self) -> dict[str, int]:
        """The path parameters that address this device in the API.

        For client.call() with an operation that has no client method, for example
        client.call("readSii", path=device.path).
        """
        return {"slavePosition": self.position}

    def file(self, name: str) -> Path:
        """Return the path of a file of the device, by the name it has on the device."""
        return self.folder / name


@dataclass(frozen=True)
class BenchDescription:
    """The contents of bench.description.toml, with the folder of each device in devices/."""

    network_adapter: str
    psu_host: str
    psu_off_seconds: float
    boot_timeout_seconds: float
    devices: list[BenchDevice]

    @classmethod
    def load(cls) -> BenchDescription:
        with open(_HERE / "bench.description.toml", "rb") as f:
            data = tomllib.load(f)
        return cls(
            network_adapter=data["networkAdapter"],
            psu_host=data["psu"]["host"],
            psu_off_seconds=data["psu"]["off_seconds"],
            boot_timeout_seconds=data["psu"]["boot_timeout_seconds"],
            devices=[
                BenchDevice(
                    position,
                    d["productName"],
                    _HERE / "devices" / d["folder"],
                    d.get("firmwareDescriptor"),
                )
                for position, d in enumerate(data["devices"], start=1)
            ],
        )


class Psu:
    """The output of the P 1535, switched by the ESP32 firmware in hil/p1535.

    It sends requests to the ESP32 only, never to the server. After a power cycle, the drives
    restart with no station address, so a test scans again or calls init before it uses them.
    """

    def __init__(self, host: str, off_seconds: float):
        self._url = f"http://{host}"
        self._off_seconds = off_seconds

    def switch(self, on: bool) -> None:
        response = requests.get(f"{self._url}/output-{'on' if on else 'off'}", timeout=5)
        response.raise_for_status()

    def cycle(self) -> None:
        """Switch the output off for long enough that every drive loses power, then on again."""
        self.switch(False)
        time.sleep(self._off_seconds)
        self.switch(True)


class Bench:
    """The bench under test: its description, its power supply, and a client of its server."""

    def __init__(self, description: BenchDescription, http_url: str, ws_url: str):
        self.description = description
        self.http_url = http_url
        self.psu = Psu(description.psu_host, description.psu_off_seconds)
        self.client = MotionMasterClient(
            http_url,
            ws_url=ws_url,
            verify=False,
            fieldbus={"driver": "soem", "networkAdapter": description.network_adapter},
            spec_copy=api_coverage.SERVED_SPEC,
        )

    @classmethod
    def from_environment(cls) -> Bench:
        """Build the bench from bench.description.toml, MM_HTTP_URL and MM_WS_URL.

        Returns after the server answers.
        """
        description = BenchDescription.load()
        http_url = os.environ.get("MM_HTTP_URL", "https://127.0.0.1:61447")
        ws_url = os.environ.get("MM_WS_URL", "wss://127.0.0.1:62281")
        _wait_for_server(http_url, timeout=60)
        return cls(description, http_url, ws_url)

    def device(self, folder: str) -> BenchDevice:
        """Return the device whose files are in devices/<folder>, for example "integro"."""
        for d in self.description.devices:
            if d.folder.name == folder:
                return d
        raise KeyError(f"bench.description.toml has no device with folder {folder!r}")

    def cold_start(self) -> None:
        """Reset the server, cycle the power of the drives, open the driver, and wait for them.

        The server forgets every device, and every drive boots again, so the start is the same on
        every run. Nothing is scanned.
        """
        self.client.reset()
        self.psu.cycle()
        self.client.init()
        self.wait_for_devices_on_wire()

    def wait_for_devices_on_wire(self) -> None:
        """Wait until the bus counts as many devices as bench.description.toml lists.

        The count is the broadcast read of getScanStatus, so a drive that restarted and has no
        station address yet counts too. The read needs an open driver, so call client.init()
        first. Raise TimeoutError when boot_timeout_seconds pass before the count matches.
        """
        expected = len(self.description.devices)
        deadline = time.monotonic() + self.description.boot_timeout_seconds
        on_wire = None
        while time.monotonic() < deadline:
            on_wire = self.client.call("getScanStatus").json()["devicesOnWire"]
            if on_wire == expected:
                return
            time.sleep(1)
        raise TimeoutError(
            f"{on_wire} device(s) on the wire after {self.description.boot_timeout_seconds} s,"
            f" expected {expected}"
        )


def server_timing_metrics(header: str) -> list[str]:
    """Return the metric names of a Server-Timing header, such as ["server"]."""
    return [entry.split(";")[0].strip() for entry in header.split(",") if entry.strip()]


def switch_off() -> None:
    """Switch the drives off, with no server.

    The workflow calls this after it stops the server, so that a run that was cancelled or stopped
    before the tests also ends with the drives off.
    """
    description = BenchDescription.load()
    Psu(description.psu_host, description.psu_off_seconds).switch(False)


def _wait_for_server(url: str, timeout: float) -> None:
    deadline = time.monotonic() + timeout
    while True:
        try:
            if requests.get(f"{url}/api/version", verify=False, timeout=5).ok:
                return
        except requests.ConnectionError:
            pass
        if time.monotonic() >= deadline:
            raise TimeoutError(f"no answer from {url} after {timeout} s")
        time.sleep(1)
