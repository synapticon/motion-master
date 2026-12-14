"""The endpoints of the server and its host, which need no bus."""

from __future__ import annotations

import semver
import yaml

from bench import Bench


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
