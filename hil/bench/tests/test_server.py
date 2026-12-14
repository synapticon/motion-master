"""The endpoints of the server and its host, which need no bus."""

from __future__ import annotations

import re
from datetime import datetime
from urllib.parse import urlsplit

import semver
import yaml

import api_coverage
from bench import Bench


# The pattern of the log: "[2026-12-14 14:56:08.175] [info] message".
_LOG_LINE = re.compile(r"\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}\] \[[a-z]+\] ")


def _server_timing_metrics(header: str) -> list[str]:
    """Return the metric names of a Server-Timing header, such as ["server"]."""
    return [entry.split(";")[0].strip() for entry in header.split(",") if entry.strip()]


def test_get_version_answers_the_version_of_the_spec(bench: Bench, record_property):
    response = bench.client.call("getVersion", check=False)
    spec = yaml.safe_load(bench.client.call("getSwaggerYml").text)

    assert response.status_code == 200, response.text
    assert response.headers["Content-Type"] == "application/json"
    body = response.json()
    assert list(body) == ["version"], body
    assert semver.Version.is_valid(body["version"]), body["version"]
    # The server, the web apps and the clients ship one version, and the spec carries it.
    assert body["version"] == spec["info"]["version"]
    # The route reads no device, so it reports the time of the server and nothing else.
    assert _server_timing_metrics(response.headers["Server-Timing"]) == ["server"]
    record_property("message", f"version {body['version']}")


def test_get_swagger_yml_answers_the_spec_of_the_server(bench: Bench, record_property):
    response = bench.client.call("getSwaggerYml", check=False)

    assert response.status_code == 200, response.text
    assert response.headers["Content-Type"] == "text/yaml; charset=utf-8"
    # A browser shows the spec in the tab and does not download it.
    assert response.headers["Content-Disposition"] == "inline"
    spec = yaml.safe_load(response.text)
    assert spec["openapi"] == "3.1.0"
    operation_ids = api_coverage.operation_ids_of(spec)
    # The spec is built into the binary, so the route reads no device.
    assert _server_timing_metrics(response.headers["Server-Timing"]) == ["server"]
    record_property("message", f"{len(response.content)} bytes, {len(operation_ids)} operations")


def test_get_started_config_answers_the_configuration_in_use(bench: Bench, record_property):
    response = bench.client.call("getStartedConfig", check=False)

    assert response.status_code == 200, response.text
    assert response.headers["Content-Type"] == "application/json"
    body = response.json()
    assert sorted(body) == ["config", "file"], body
    assert body["file"] is None or isinstance(body["file"], str), body["file"]
    config = body["config"]
    # The test reached the server on this port, so the server must report it.
    assert config["server"]["httpPort"] == urlsplit(bench.http_url).port
    assert config["server"]["bindAddress"] != ""
    # The server reports the directory in use, never the empty value that means the default.
    directories = {
        "userCache.directory": config["userCache"]["directory"],
        "logging.file.directory": config["logging"]["file"]["directory"],
        "parameterCache.directory": config["parameterCache"]["directory"],
        "esiCache.directory": config["esiCache"]["directory"],
        "recorder.dumpDir": config["recorder"]["dumpDir"],
    }
    assert "" not in directories.values(), directories
    # The route reads no device, so it reports the time of the server and nothing else.
    assert _server_timing_metrics(response.headers["Server-Timing"]) == ["server"]
    record_property("message", f"file {body['file']}, cache {directories['userCache.directory']}")


def test_get_system_info_answers_every_field_of_the_spec(bench: Bench, record_property):
    response = bench.client.call("getSystemInfo", check=False)

    assert response.status_code == 200, response.text
    assert response.headers["Content-Type"] == "application/json"
    body = response.json()
    strings = [
        "osName",
        "kernel",
        "architecture",
        "hostname",
        "cpuModel",
        "container",
        "dockerVersion",
    ]
    numbers = ["cpuCores", "totalMemoryBytes", "diskTotalBytes", "diskFreeBytes"]
    assert sorted(body) == sorted(strings + numbers), body
    for name in strings:
        assert type(body[name]) is str, (name, body[name])
    for name in numbers:
        assert type(body[name]) is int, (name, body[name])
    # Every host has a processor, so a count of 0 means the server could not read it.
    assert body["cpuCores"] > 0
    # The route reads no device, so it reports the time of the server and nothing else.
    assert _server_timing_metrics(response.headers["Server-Timing"]) == ["server"]
    record_property("message", f"{body['osName']}, {body['cpuCores']} cores")


def test_get_log_answers_the_lines_in_memory(bench: Bench, record_property):
    response = bench.client.call("getLog", check=False)

    assert response.status_code == 200, response.text
    assert response.headers["Content-Type"] == "text/plain; charset=utf-8"
    # The bench fixture resets the server, which logs, so the log is never empty here.
    lines = response.text.splitlines()
    assert lines, "the log is empty"
    # A message can hold a line break, so only the first line is sure to start with the pattern.
    assert _LOG_LINE.match(lines[0]), lines[0]
    assert response.text.endswith("\n")
    # The route reads no device, so it reports the time of the server and nothing else.
    assert _server_timing_metrics(response.headers["Server-Timing"]) == ["server"]
    record_property("message", f"{len(lines)} lines, {len(response.content)} bytes")


def test_get_network_adapters_lists_the_adapter_of_the_bus(bench: Bench, record_property):
    response = bench.client.call("getNetworkAdapters", check=False)
    wired = bench.client.call("getNetworkAdapters", query={"wiredOnly": "true"}, check=False)

    assert response.status_code == 200, response.text
    assert response.headers["Content-Type"] == "application/json"
    adapters = response.json()
    for adapter in adapters:
        assert sorted(adapter) == ["description", "macLinux", "macWindows", "name", "wired"]
        assert type(adapter["wired"]) is bool, adapter
        texts = [adapter[k] for k in ["description", "macLinux", "macWindows", "name"]]
        assert all(type(text) is str for text in texts), adapter
        assert re.fullmatch(r"([0-9A-F]{2}:){5}[0-9A-F]{2}", adapter["macLinux"]), adapter
        assert adapter["macWindows"] == adapter["macLinux"].replace(":", "-"), adapter
    names = [adapter["name"] for adapter in adapters]
    assert bench.description.network_adapter in names, names
    # The route reads no device, so it reports the time of the server and nothing else.
    assert _server_timing_metrics(response.headers["Server-Timing"]) == ["server"]

    # The bus runs on a wired hardware adapter, so the filter keeps it and drops the loopback.
    assert wired.status_code == 200, wired.text
    wired_names = [adapter["name"] for adapter in wired.json()]
    assert bench.description.network_adapter in wired_names, wired_names
    assert "lo" not in wired_names, wired_names
    # The filter keeps exactly the adapters that the full list marks as wired.
    assert wired_names == [adapter["name"] for adapter in adapters if adapter["wired"]]
    record_property("message", f"{len(names)} adapters, wired: {', '.join(wired_names)}")


def test_get_cert_answers_the_certificate_file(bench: Bench, record_property):
    response = bench.client.call("getCert", check=False)

    assert response.status_code == 200, response.text
    assert response.headers["Content-Type"] == "application/json"
    cert = response.json()
    required = ["path", "subject", "issuer", "dnsNames", "notBefore", "notAfter"]
    required += ["daysRemaining", "expired", "expiresSoon", "chain"]
    assert sorted(cert) == sorted(required), cert
    assert datetime.fromisoformat(cert["notBefore"]) < datetime.fromisoformat(cert["notAfter"])
    # The server heals an expired certificate at start, so it never runs with one.
    assert cert["expired"] is False, cert
    # Every certificate that the image can use carries this name, the self-signed one too.
    assert "local.motion-master.synapticon.com" in cert["dnsNames"], cert["dnsNames"]
    assert cert["chain"] and cert["chain"][0]["subject"] == cert["subject"], cert["chain"]
    # The route reads a file and no device, so it reports the time of the server and nothing else.
    assert _server_timing_metrics(response.headers["Server-Timing"]) == ["server"]
    record_property("message", f"{cert['issuer']}, {cert['daysRemaining']} days left")


def test_refresh_cert_installs_the_certificate_of_the_release(bench: Bench, record_property):
    # It downloads from GitHub and overwrites the certificate files of the server. That is safe
    # here, because the server runs in a container that the next run builds again.
    response = bench.client.call("refreshCert", check=False)
    after = bench.client.call("getCert").json()

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["restartRequired"] is True, body
    assert body["expired"] is False, body
    # The answer describes the file that the refresh installed, which getCert now reads too.
    assert body["notAfter"] == after["notAfter"], (body["notAfter"], after["notAfter"])
    record_property("message", f"installed, {body['daysRemaining']} days left")
