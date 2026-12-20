<p align="center"><img src="images/logo.svg" width="96" alt="RockyCode logo"></p>

<h1 align="center">RockyCode for VS Code</h1>

<p align="center">A coding agent in your editor, running on your company's own models. Nothing leaves the network.</p>

![RockyCode: welcome screen, an answer, and an edit waiting for approval](images/screenshots/overview.png)

RockyCode is a chat panel for the company's private OpenCode build. It reads your project, edits files and runs
commands, and asks first where your rules say so. The extension starts the local `rockycode` background service and
does everything through it, so it uses the same model endpoints, keys and network guard as the terminal app.

## Install

1. Install the program from the release: `rockycode-<version>-windows-x64.msi` on Windows, or
   `rockycode_<version>_amd64.deb` on Ubuntu (`sudo apt install ./rockycode_<version>_amd64.deb`).
2. Add your model endpoints once: run `rockycode setup` in a terminal, or **RockyCode: Set Up Model Endpoints** from
   the Command Palette (`Ctrl+Shift+P`).
3. Install the extension: download `rockycode-<version>.vsix` from the same release, then in VS Code open the
   Extensions view, `...` menu, **Install from VSIX...**
4. Click the RockyCode icon in the activity bar, or press `Ctrl+Esc`.

If VS Code can't find the program, set **RockyCode: Executable** to the full path of `rockycode.exe`. By default it
looks in `%LOCALAPPDATA%\Programs\rockycode\` (where the MSI installs it), then on your PATH (where the `.deb` puts it), then
for an older install named `opencode`.

## Using it

### Ask, and give it context

Type in the box at the bottom and press **Enter** (**Shift+Enter** for a new line).

- **The code you're looking at goes along automatically.** The chip above the input shows the open file, or your
  selected lines. Click it to leave it out of the next message.
- **`@` mentions a file.** Type `@` and part of a name, pick with the arrow keys and **Enter**.
- **Paste or drop** screenshots and files into the box. If your chat model is text-only, your vision model (VLM)
  describes each image for it automatically, so you can keep chatting with the LLM.
- **Right-click** code or files and choose **RockyCode: Add Selection/File to Chat**, or press `Ctrl+Alt+K`.

![An answer with its reasoning folded away; the context meter shows 14% of the model's window used](images/screenshots/chat.png)

The ring next to the `@` button shows how full the model's context is. When it turns yellow, `/compact` summarizes
the chat so far to free up space.

| Mention a file with `@`                                          | Commands with `/`                                    |
| ---------------------------------------------------------------- | ---------------------------------------------------- |
| ![File search after typing @mod](images/screenshots/mention.png) | ![The command menu](images/screenshots/commands.png) |

### Commands

Type `/` to see them all. Your project's own commands and skills appear in the same list.

| Command    | What it does                                 |
| ---------- | -------------------------------------------- |
| `/new`     | Start a new chat                             |
| `/compact` | Summarize the chat so far to free up context |
| `/history` | Open an earlier chat                         |
| `/agents`  | Create an agent for a task (see below)       |
| `/plan`    | Switch to plan mode                          |
| `/setup`   | Add or change model endpoints and keys       |
| `/tab`     | Open another chat in an editor tab           |

### Modes

The button at the bottom left shows the mode. Click it or press **Shift+Tab** to switch.

| Mode                      | What happens                                                         |
| ------------------------- | -------------------------------------------------------------------- |
| ✋ **Ask before edits**   | Every file edit waits for your approval (the default)                |
| ⏵⏵ **Edit automatically** | Edits go ahead without asking; commands still follow your rules      |
| ⏸ **Plan mode**          | Uses the Plan agent: it reads and plans, and doesn't change anything |

### Approving edits and commands

When RockyCode wants to edit a file or run a command, a card shows exactly what it will do. For an edit, the proposed
change also opens in VS Code's diff editor. Answer with a click, or the number keys:

1. **Yes**
2. **Yes, and don't ask again for this**
3. **No**, then type what it should do instead

![An edit waiting for approval, with its diff](images/screenshots/permission.png)

### Reviewing changes

Every step shows as a line: `● Edit (file)`, `● Bash (command)`, with the result underneath. Click one to expand it.
**N files changed** under the input lists everything this chat changed. Click a file to open its diff, where the
right side is the real file and you can edit it directly.

![Steps in a chat, and the list of changed files](images/screenshots/changes.png)

### Rewind and fork

Hover over one of your messages to see these buttons:

- **↶ Rewind**: go back to before that message. Later messages are hidden, **and their file changes are undone**. The
  message goes back in the input so you can change it and send it again. Until you send, **Undo** puts everything back.
- **⑂ Fork**: start a new chat from before that message, and keep the original chat as it is.

![A rewound chat, with the prompt back in the input box](images/screenshots/rewind.png)

### Earlier chats and tabs

Click the chat title to see earlier chats in this folder. Chats are shared with the `rockycode` terminal app, so you can
start in one and carry on in the other. **⧉** (or `/tab`, or `Ctrl+Shift+Alt+Esc`) opens another chat in an editor tab,
so you can run several at once.

<img src="images/screenshots/history.png" width="360" alt="Earlier chats">

## Agents for your tasks

Click **✦** (or type `/agents`) and describe a task, for example "review STM32 HAL code for blocking calls inside
interrupts". Your model writes the agent's instructions and picks how much it may do. RockyCode saves the agent to
`.rockycode/agents/<name>.md` in the project (or `.opencode/agents/` if the project only has that older folder):

| Access        | The agent may                                                                        |
| ------------- | ------------------------------------------------------------------------------------ |
| **read-only** | Read and report; it can't edit files or run commands (reviews, audits, explanations) |
| **edit**      | Edit files; it asks before running commands                                          |
| **full**      | Follow your normal rules                                                             |

The agent then appears in the agent list next to the mode button, and the main agent can hand work to it. Edit the file
to refine it, and commit it so the whole team gets it.

## Keys

| Keys                 | Action                                           |
| -------------------- | ------------------------------------------------ |
| `Ctrl+Esc`           | Open or focus RockyCode                          |
| `Ctrl+Shift+Esc`     | New chat                                         |
| `Ctrl+Shift+Alt+Esc` | New chat in an editor tab                        |
| `Ctrl+Alt+K`         | Add the selection to the chat                    |
| `Shift+Tab`          | Switch mode (in the input)                       |
| `Esc`                | Stop the current answer                          |
| `↑`                  | Bring back your last message (in an empty input) |
| `1` `2` `3`          | Answer a waiting approval                        |

On macOS use `Cmd` for `Ctrl`.

## Settings

| Setting                          | Default |                                                                               |
| -------------------------------- | ------- | ----------------------------------------------------------------------------- |
| `rockycode.executable`           | empty   | Full path to `rockycode.exe`, if it isn't found on its own                    |
| `rockycode.initialMode`          | `ask`   | Mode for new chats: `ask`, `auto` or `plan`                                   |
| `rockycode.openDiffOnPermission` | `true`  | Open an edit's proposed change in the diff editor while it waits for approval |

## Troubleshooting

- **"Can't reach the RockyCode service"**: check that `rockycode --version` works in a terminal, or set
  `rockycode.executable`. Then click **Retry**.
- **No models in the list**: run `/setup` and check the endpoint's base URL and key.
- **`EGRESS_BLOCKED`**: the endpoint isn't on a private network. `rockycode setup` offers to allow its host name.
- Details of every connection are in **Output > RockyCode**.

## Develop

```sh
bun install
bun run typecheck
bun run test          # unit tests
bun run package       # dist/rockycode.vsix
```

`README.vsix.md` is this guide without the screenshots; it goes into the `.vsix`. Keep the two in step.

`test/controller.e2e.ts` drives the chat controller against a running server:
`bun test/controller.e2e.ts <url> <password> <project-dir>`.
