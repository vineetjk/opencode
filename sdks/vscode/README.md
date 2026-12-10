# RockyCoder for VS Code

A chat panel for the company's private OpenCode build. It talks to your own model endpoints only: the extension
starts the local `opencode` background service and everything goes through it, so the same egress rules apply.

## Install

1. Install the program first: `opencode-private-<version>-windows-x64.msi` from the release.
2. Run `opencode setup` once (or use **RockyCoder: Set Up Model Endpoints** inside VS Code) to add your endpoints and keys.
3. In VS Code: Extensions view > `...` menu > **Install from VSIX...** > pick `rockycoder-<version>.vsix`.
4. Click the RockyCoder icon in the activity bar.

If VS Code can't find the program, set **RockyCoder: Executable** (`rockycoder.executable`) to the full path of
`opencode.exe`. By default it looks in `%LOCALAPPDATA%\Programs\opencode\` (where the MSI installs it), then on PATH.

## Use

| Do this                                  | How                                                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Open the chat                            | `Ctrl+Esc` (`Cmd+Esc` on macOS), or the activity-bar icon                                             |
| New chat                                 | `Ctrl+Shift+Esc`, or `+` in the panel                                                                 |
| Send selected lines with the next prompt | Select code, `Ctrl+Alt+K`, or right-click > **RockyCoder: Add Selection to Chat**                     |
| Send whole files                         | Right-click files in the Explorer > **RockyCoder: Add File to Chat**, or 📎 in the panel              |
| Earlier chats                            | ☰ in the panel. Chats are shared with the `opencode` terminal app                                    |
| Pick agent and model                     | The two lists under the input box                                                                     |
| Stop a running answer                    | **Stop**                                                                                              |
| See what changed                         | "N files changed" above the input, or **RockyCoder: Show Changed Files**; opens VS Code's diff editor |

When the agent wants to edit a file or run a command that your rules say to ask about, a card shows the command, or the
exact diff it would apply (**Open diff** shows it side by side). Choose **Allow once**, **Always allow** or **Deny**.
Set `rockycoder.autoApproveEdits` to let new chats edit files without asking; commands still follow your rules.

## Agents for your tasks

Use ✦ in the panel (or **RockyCoder: Create Agent**) and describe the task, for example
"review STM32 HAL code for blocking calls inside interrupts". Your model writes the agent's instructions and picks its
access level, and RockyCoder saves it to `.opencode/agents/<name>.md` in the project:

- **read-only**: may read and report, can't edit files or run commands (reviews, audits, explanations);
- **edit**: may edit files, asks before running commands;
- **full**: follows your normal rules.

The agent then appears in the agent list, and the main agent can hand work to it. Edit the file to refine it, and
commit it so the whole team gets it.

## Develop

```sh
bun install
bun run typecheck
bun run test          # unit tests
bun run package       # dist/rockycoder.vsix
```

`test/controller.e2e.ts` drives the chat controller against a running server:
`bun test/controller.e2e.ts <url> <password> <project-dir>`.
