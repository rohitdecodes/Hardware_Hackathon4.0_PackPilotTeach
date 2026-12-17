#!/usr/bin/env sh
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/backend" && python -m pytest -q && python -m compileall app
cd "$ROOT/frontend" && npm run lint && npm run typecheck && npm run test -- --run && npm run build
cd "$ROOT" && git diff --check
