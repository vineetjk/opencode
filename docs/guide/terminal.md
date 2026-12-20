# Terminal UI

Run `rockycode` in your project's folder. RockyCode opens its terminal UI, reads the project as it needs to, and keeps
each conversation as a session you can come back to.

![A RockyCode session in the terminal](/screenshots/tui/session.png)

## Ask

Type what you want and press **Enter**. Press **Shift+Enter** (or **Ctrl+J**) for a new line, and **Esc** to stop
RockyCode while it works.

- Type `@` and part of a file name to add that file to your message.
- Type `/` for commands. Your project's own commands and skills appear in the same list.
- Paste a screenshot into the prompt. If your model can't read images, your vision model
  [describes it](/guide/images) first.

![Adding a file to a message with @](/screenshots/tui/mention.png)

## Agents

**Shift+Tab** switches between agents:

- **Build** (the default) reads, edits files and runs commands.
- **Plan** reads and plans, and doesn't change anything.

`/agents` lists every agent, including ones your project defines.

## Models

`/models` (or **Ctrl+X** then **M**) lists the models from all your endpoints. **F2** switches to the model you used
before. RockyCode finds the models itself; see [Models](/guide/models).

![Choosing a model](/screenshots/tui/models.png)

## Sessions

| Do this                     | Command     | Keys              |
| --------------------------- | ----------- | ----------------- |
| Start a new session         | `/new`      | **Ctrl+X** **N**  |
| Open an earlier session     | `/sessions` | **Ctrl+X** **L**  |
| Undo the last message       |             | **Ctrl+X** **U**  |
| Summarize to free up space  |             | **Ctrl+X** **C**  |
| See all commands            |             | **Ctrl+P**        |
| Quit                        | `/exit`     | **Ctrl+C**        |

More in [Keyboard shortcuts](/reference/keys).

## Run without the UI

`rockycode run` sends one message and prints the answer, which is handy in scripts:

```bash
rockycode run "List the TODO comments in src/"
```
