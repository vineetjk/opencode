// Drives the chat controller against a running OpenCode server: `bun test/controller.e2e.ts <url> <password> <dir>`.
import "../src/polyfill"
import { OpenCode } from "../../../packages/client/src/promise/index"
import { Controller, type Host } from "../src/core/controller"
import type { State } from "../src/protocol"

const [url, password, directory] = process.argv.slice(2)
const client = OpenCode.make({
  baseUrl: url!,
  headers: { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` },
})
const states: State[] = []
const diffs: { file: string; patch: string }[] = []
const host: Host = {
  render: (state) => void states.push(state),
  post: () => undefined,
  openFile: () => {},
  openDiff: (file, patch) => void diffs.push({ file, patch }),
  pickFiles: async () => [],
  createAgent: () => {},
  setup: () => {},
  reconnect: () => {},
  defaultMode: () => "ask",
  savePaste: async (name) => `/tmp/rc/project/${name}`,
  openInTab: () => undefined,
  error: (message) => console.error("host error:", message),
}
const controller = new Controller(client, directory!, host)
const latest = () => controller.snapshot
const until = async (label: string, test: (state: State) => boolean, ms = 30_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (test(latest())) return console.log(`ok  ${label}`)
    await Bun.sleep(100)
  }
  console.log(`FAIL ${label}`)
  console.log(JSON.stringify(latest(), null, 1).slice(0, 3000))
  process.exit(1)
}

await controller.start()
await until("models load", (s) => s.models.some((m) => m.id.startsWith("company-llm/")))
await until("agents load", (s) => s.agents.length > 0)
console.log(
  "    default model:",
  latest().model,
  "| agents:",
  latest()
    .agents.map((a) => a.id)
    .join(","),
)

// 1. A plain question streams an answer.
await controller.handle({ type: "send", text: "hello there" })
await until("session created", (s) => s.sessionID !== undefined)
await until(
  "answer complete",
  (s) =>
    !s.running &&
    s.messages.some(
      (m) =>
        m.type === "assistant" && m.done && m.blocks.some((b) => b.type === "text" && b.text.includes("word by word")),
    ),
)
const partial = new Set(
  states.flatMap((s) =>
    s.messages.flatMap((m) =>
      m.type === "assistant" && !m.done ? m.blocks.flatMap((b) => (b.type === "text" ? [b.text.length] : [])) : [],
    ),
  ),
)
console.log(`    distinct partial text lengths rendered while streaming: ${partial.size}`)

// This build lets simple commands and project edits run without asking; require approval here to test prompts.
await client.session.update({
  sessionID: latest().sessionID!,
  permissions: [
    { action: "shell", resource: "*", effect: "ask" },
    { action: "edit", resource: "*", effect: "ask" },
  ],
})
await until("chat appears in history", (s) => s.sessions.some((x) => x.id === s.sessionID))

// 2. A shell command asks for permission; answering runs it.
await controller.handle({ type: "send", text: "RUN_SHELL please" })
await until("permission asked", (s) => s.permissions.length === 1)
const permission = latest().permissions[0]!
console.log(`    permission: ${permission.action} ${permission.resources.join(" ")} canSave=${permission.canSave}`)
await controller.handle({ type: "permission", id: permission.id, decision: "once" })
await until("shell tool completed", (s) =>
  s.messages.some(
    (m) =>
      m.type === "assistant" &&
      m.blocks.some(
        (b) =>
          b.type === "tool" &&
          b.name === "shell" &&
          b.state.status === "completed" &&
          b.state.output.includes("hi-from-shell"),
      ),
  ),
)
await until(
  "turn finished",
  (s) => !s.running && s.messages.at(-1)?.type === "assistant" && (s.messages.at(-1) as { done: boolean }).done,
)

// 3. An edit asks, applies, and shows up as a changed file with a diff.
await controller.handle({ type: "send", text: "EDIT_FILE now" })
await until("edit permission asked", (s) => s.permissions.some((p) => p.action === "edit"))
await controller.handle({
  type: "permission",
  id: latest().permissions.find((p) => p.action === "edit")!.id,
  decision: "once",
})
await until("file changed", (s) => s.changes.some((c) => c.file.endsWith("hello.txt")))
console.log("    file now:", (await Bun.file(`${directory}/hello.txt`).text()).trim())
await controller.handle({ type: "openDiff", file: latest().changes[0]!.file })
await until("diff opened", () => diffs.length === 1)
console.log(
  "    patch:",
  diffs[0]!.patch
    .split("\n")
    .filter((l) => /^[-+][^-+]/.test(l))
    .join(" | "),
)

// 4. History: a new chat clears, reopening restores the messages.
const id = latest().sessionID!
controller.newChat()
await until("new chat is empty", (s) => s.sessionID === undefined && s.messages.length === 0)
await controller.handle({ type: "openSession", id })
await until(
  "reopened chat has its messages",
  (s) => s.sessionID === id && s.messages.filter((m) => m.type === "user").length === 3,
)
console.log(
  "    messages:",
  latest()
    .messages.map((m) =>
      m.type === "assistant"
        ? `assistant[${m.blocks.map((b) => (b.type === "tool" ? `tool:${b.name}` : b.type)).join(",")}]`
        : m.type,
    )
    .join(" "),
)
controller.dispose()
console.log("ALL PASSED")
process.exit(0)
