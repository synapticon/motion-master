#!/usr/bin/env bash
# Run Motion Master for local UI development: every origin is allowed, so the Vite dev server and
# the hosted web apps all reach it, and logging is at debug level. Extra args are forwarded.
# Set CORS_ORIGINS to allow only some origins, such as
# CORS_ORIGINS=http://localhost:5173 ./tools/run-dev.sh
# Every origin means every web page in the browser can command a drive on this server, so use it
# only for development.
# The origins and log level are passed via env vars — run.sh bakes them into a generated
# config file, since there are no CLI flags for these settings.
# Debug, not trace: the background ParameterRefresher polls SDOs continuously, and its
# per-read logs (demoted to trace by ScopedQuietSdoLog in comm/sdo_log.h) would flood the
# terminal with SDO reads at trace level. Debug keeps user-initiated reads visible without them.
set -euo pipefail
preset="${1:-x64-linux-debug}"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CORS_ORIGINS="${CORS_ORIGINS:-*}" LOG_LEVEL=debug "$script_dir/run.sh" "$preset" "${@:2}"
