"""Which operations of the HTTP API the bench tests call.

A test covers an operation when it calls it with `client.call(operation_id, ...)` itself. A call
that a helper of the client makes, such as `client.reset()`, does not cover the operation, because
a helper raises on every error status and does not check the documented answers of the route. The
helpers send their requests through `call()` too, so the recorder tells the two apart by the file
of the function that called `call()`.
"""

from __future__ import annotations

import functools
import sys
from pathlib import Path

import yaml
from motion_master_client import MotionMasterClient

# The client of the bench writes here the spec that the server sends. The list counts the
# operations of the server under test, which is a released image when the run names a version, and
# then differs from the spec in the checkout.
SERVED_SPEC = Path(__file__).resolve().parent / "served-swagger.yml"
TESTS = Path(__file__).resolve().parent / "tests"

_HTTP_METHODS = {"get", "put", "post", "delete", "patch", "head", "options"}

# The operationIds that a test called, and those that only a helper called.
called_by_tests: set[str] = set()
called_by_helpers: set[str] = set()


def install() -> None:
    """Record every operation that a client sends from now on, in this process."""
    original = MotionMasterClient.call

    @functools.wraps(original)
    def call(self, operation_id, *args, **kwargs):
        caller = Path(sys._getframe(1).f_code.co_filename).resolve()
        if caller.is_relative_to(TESTS):
            called_by_tests.add(operation_id)
        else:
            called_by_helpers.add(operation_id)
        return original(self, operation_id, *args, **kwargs)

    MotionMasterClient.call = call


def operation_ids(spec: Path = SERVED_SPEC) -> list[str]:
    """Return every operationId of the spec file, in the order of the spec."""
    return operation_ids_of(yaml.safe_load(spec.read_text(encoding="utf-8")))


def operation_ids_of(document: dict) -> list[str]:
    """Return every operationId of a parsed spec, in the order of the spec."""
    ids = []
    for item in document.get("paths", {}).values():
        for method, operation in item.items():
            if method in _HTTP_METHODS and isinstance(operation, dict):
                if "operationId" in operation:
                    ids.append(operation["operationId"])
    return ids


def coverage_markdown(all_ids: list[str], by_tests: set[str], by_helpers: set[str]) -> str:
    """Return the coverage list: the count, then every operation that no test called."""
    missing = [i for i in all_ids if i not in by_tests]
    lines = [
        "## API coverage",
        "",
        f"{len(all_ids) - len(missing)} of {len(all_ids)} operations of the server are called"
        " by a test.",
        "",
    ]
    if missing:
        lines += [
            "| Operation | Called by a helper only |",
            "| --- | --- |",
        ]
        for operation_id in missing:
            helper = "yes" if operation_id in by_helpers else ""
            lines.append(f"| `{operation_id}` | {helper} |")
    return "\n".join(lines) + "\n\n"
