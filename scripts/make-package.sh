#!/usr/bin/env bash
# Builds release/telemetry-stack-<version>.tar.gz: everything a Pi needs, no build tools required there.
set -euo pipefail
cd "$(dirname "$0")/.."
ver="$(node -p 'require("./package.json").version')"
npm run --silent bundle
out="release/telemetry-stack"
rm -rf "$out" && mkdir -p "$out/telemetry-mcp" "$out/firmware"
cp -r pi-stack/. "$out/"
rm -rf "$out/.env" "$out/mosquitto/config/passwd" "$out"/grafana/dashboards/*.json "$out/tools" "$out/panelworks" "$out/firmware/build" "$out/docs/how-this-was-built.md" "$out/ntfy" "$out/projects"
# the project builder (playbook + toolbox) and the sample projects
cp -r project-builder "$out/project-builder"
mkdir -p "$out/projects"
for p in door-alarm fridge-monitor; do
  cp -r "projects/$p" "$out/projects/$p"
  rm -rf "$out/projects/$p/generated" "$out/projects/$p/settings.env"
done
find "$out/projects" -name secrets.h -delete
cp bundle/telemetry-mcp.mjs "$out/telemetry-mcp/"
cp -r firmware/esp32-lab-sensor "$out/firmware/"
rm -f "$out/firmware/esp32-lab-sensor/secrets.h"
cp LICENSE "$out/" 2>/dev/null || true
chmod +x "$out"/*.sh "$out"/extras/*.sh "$out"/projects/*/install.sh
# nothing secret or personal may ship: fail the build if a known secret file slipped in
if find "$out" -name secrets.h -o -name .env -o -name panel.env -o -name settings.env | grep -q .; then echo "secret file in package"; exit 1; fi
tar -C release -czf "release/telemetry-stack-$ver.tar.gz" telemetry-stack
echo "release/telemetry-stack-$ver.tar.gz ($(du -h "release/telemetry-stack-$ver.tar.gz" | cut -f1))"
