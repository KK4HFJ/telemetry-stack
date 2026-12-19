# AGENTS.md: start here

This is the **source repository** of telemetry-stack. What a user installs is the download
package, built from the `pi-stack/` folder.

## Helping someone set up their Pi or build a project?

Use the package's own instructions: **[pi-stack/AGENTS.md](pi-stack/AGENTS.md)**. In the
downloaded package that same file sits at the top of `~/telemetry-stack/`. Get the package on the
Pi with:

```bash
curl -LO https://github.com/KK4HFJ/telemetry-stack/releases/latest/download/telemetry-stack.tar.gz
tar -xzf telemetry-stack.tar.gz && cd telemetry-stack
```

then follow `AGENTS.md` there. Don't install from a clone of this repository: the package
contains a built copy of telemetry-mcp that the repository doesn't.

The user wants to understand something they built? Explain it from the files: the project's
`brief.md`, `build-log.md` and write-up, its `AGENTS.md` and `hardware.md`, and the code.

## Working on the repository itself?

| Folder | What it is |
|---|---|
| `pi-stack/` | Everything that ships to the Pi: installer, `manage.sh`, extras, the user-facing `AGENTS.md` |
| `projects/` | The sample projects (copied into the package) |
| `project-builder/` | The playbook (`SKILL.md`) and `TOOLBOX.md` (copied into the package) |
| `src/`, `test/` | telemetry-mcp, the MCP server (`npm run build`, `npm test`) |
| `scripts/` | `make-package.sh` builds `release/telemetry-stack-<version>.tar.gz`; dashboard generators and test helpers |

Never commit `.env`, `secrets.h`, `settings.env` or anything under `generated/`: `.gitignore`
covers them, and `make-package.sh` refuses to build if one slips into the package.
