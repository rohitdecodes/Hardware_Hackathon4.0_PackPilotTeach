$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
cd "$Root\backend"; python -m pytest -q; python -m compileall app
cd "$Root\frontend"; npm run lint; npm run typecheck; npm run test -- --run; npm run build
cd $Root; git diff --check
