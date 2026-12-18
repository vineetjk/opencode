# Files and settings

## Where RockyCode keeps things

| What                     | Linux and macOS                                                         | Windows                               |
| ------------------------ | ----------------------------------------------------------------------- | ------------------------------------- |
| Your settings            | `~/.config/rockycode/rockycode.json`                                    | `%USERPROFILE%\.config\rockycode\`    |
| Network allowlists       | `egress-allow.txt` and `web-allow.txt` in the same folder               | the same folder                       |
| Sessions and other data  | `~/.local/share/rockycode`, `~/.local/state/rockycode`, `~/.cache/rockycode` | under your user profile          |
| A project's settings     | `rockycode.json` in the project, and the `.rockycode/` folder           | the same                              |
| Settings for the machine | `/etc/rockycode` (Linux), `/Library/Application Support/rockycode` (macOS) | `C:\ProgramData\rockycode`         |

`rockycode.jsonc` works too, if you want comments in the file.

The project's `.rockycode/` folder holds its agents (`.rockycode/agents/`), commands, skills and plugins. Commit it so
the whole team gets them.

## Coming from OpenCode

RockyCode still reads everything OpenCode used, so an existing setup keeps working:

- If `~/.config/rockycode` doesn't exist but `~/.config/opencode` does, RockyCode keeps using the `opencode` folder.
  The same goes for the data, state and cache folders.
- In one folder, `rockycode.json` wins over `opencode.json`, and in a project `.rockycode/` wins over `.opencode/`.
- Every `OPENCODE_*` environment variable still works. If both are set, the `ROCKYCODE_*` one wins.

## Which settings win

RockyCode merges settings from several places. From lowest to highest:

1. Your settings in the config folder.
2. The project's `rockycode.json` and `.rockycode/` folder.
3. The machine's settings in the system folder. An administrator's [policy](/admin/policy) here can't be overridden.

## Environment variables

| Variable                  | What it does                                                         |
| ------------------------- | -------------------------------------------------------------------- |
| `ROCKYCODE_CONFIG_DIR`    | Use another folder for your settings                                 |
| `ROCKYCODE_EGRESS_ALLOW`  | Hosts the [network guard](/admin/network-guard) allows, comma-separated |
| `ROCKYCODE_WEB_ALLOW`     | Sites agents may read in [web mode](/guide/web-mode), comma-separated |
| `ROCKYCODE_MODELS_URL`    | An internal mirror of the model catalog                              |

## Administrators on managed machines

- **Windows Group Policy:** the value `Config` under `HKLM\SOFTWARE\Policies\rockycode`.
- **macOS MDM:** the profile domain `ai.rockycode.managed`.
