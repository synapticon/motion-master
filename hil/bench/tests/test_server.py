"""The endpoints of the server and its host, which need no bus."""

from __future__ import annotations

import re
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
