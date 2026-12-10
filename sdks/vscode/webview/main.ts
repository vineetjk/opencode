import DOMPurify from "dompurify"
import { marked } from "marked"
import type { Block, Form, FormField, Message, Permission, Request, State, ToolState, Update } from "../src/protocol"

declare function acquireVsCodeApi(): {
  postMessage(message: Request): void
  getState(): unknown
  setState(value: unknown): void
}

const vscode = acquireVsCodeApi()
const send = (request: Request) => vscode.postMessage(request)

marked.setOptions({ gfm: true, breaks: false })

const app = document.getElementById("app")!
app.innerHTML = `
  <header class="bar">
    <button class="icon" data-action="history" title="Chat history">☰</button>
    <div class="title" id="title">New chat</div>
    <button class="icon" data-action="agent-create" title="Create an agent from a description">✦</button>
    <button class="icon" data-action="new" title="New chat">＋</button>
  </header>
  <div id="banner"></div>
  <main id="body"></main>
  <section id="pending"></section>
  <footer class="composer">
    <div id="changes"></div>
    <div id="chips"></div>
    <textarea id="input" rows="3" placeholder="Ask RockyCoder to explain, change or build something…  (Enter to send, Shift+Enter for a new line)"></textarea>
    <div class="row">
      <select id="agent" title="Agent"></select>
      <select id="model" title="Model"></select>
      <span class="spacer"></span>
      <button class="icon" data-action="attach" title="Attach files">📎</button>
      <button id="send" class="primary" data-action="send">Send</button>
    </div>
  </footer>`

const body = document.getElementById("body")!
const input = document.getElementById("input") as HTMLTextAreaElement
const sendButton = document.getElementById("send") as HTMLButtonElement
const agentSelect = document.getElementById("agent") as HTMLSelectElement
const modelSelect = document.getElementById("model") as HTMLSelectElement

/** Rendered Markdown by source text: streaming re-renders the same text many times. */
const markdownCache = new Map<string, string>()
/** Disclosure blocks the user opened or closed, so re-rendering keeps them as they were. */
const toggled = new Map<string, boolean>()
let state: State | undefined

window.addEventListener("message", (event: MessageEvent<Update>) => {
  if (event.data.type === "focus") return input.focus()
  state = event.data.state
  draw(state)
})

input.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return
  event.preventDefault()
  submit()
})
input.addEventListener("input", grow)
agentSelect.addEventListener("change", () => send({ type: "agent", id: agentSelect.value }))
modelSelect.addEventListener("change", () => send({ type: "model", id: modelSelect.value }))

document.addEventListener(
  "toggle",
  (event) => {
    const target = event.target
    if (target instanceof HTMLDetailsElement && target.dataset.key) toggled.set(target.dataset.key, target.open)
  },
  true,
)

document.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-action]")
  if (!target) return
  const data = target.dataset
  switch (data.action) {
    case "history":
      return send({ type: "view", view: state?.view === "history" ? "chat" : "history" })
    case "back":
      return send({ type: "view", view: "chat" })
    case "new":
      return send({ type: "newChat" })
    case "agent-create":
      return send({ type: "createAgent" })
    case "send":
      return state?.running && !input.value.trim() ? send({ type: "stop" }) : submit()
    case "attach":
      return send({ type: "attachFile" })
    case "unattach":
      return send({ type: "removeAttachment", id: data.id! })
    case "open-session":
      return send({ type: "openSession", id: data.id! })
    case "delete-session":
      event.stopPropagation()
      return send({ type: "deleteSession", id: data.id! })
    case "permission":
      return send({ type: "permission", id: data.id!, decision: data.decision as "once" | "always" | "reject" })
    case "form":
      return submitForm(data.id!)
    case "cancel-form":
      return send({ type: "cancelForm", id: data.id! })
    case "open-file":
      return send({ type: "openFile", path: data.path!, line: data.line ? Number(data.line) : undefined })
    case "diff":
      return send({ type: "openDiff", file: data.file! })
    case "patch":
      return send({
        type: "openPatch",
        file: data.file!,
        patch: patchFor(data.key!),
        proposed: data.proposed === "true",
      })
    case "reconnect":
      return send({ type: "reconnect" })
    case "setup":
      return send({ type: "setup" })
  }
})

send({ type: "ready" })

function submit() {
  const text = input.value
  if (!text.trim() && !state?.attachments.length) return
  send({ type: "send", text })
  input.value = ""
  grow()
}

function grow() {
  input.style.height = "auto"
  input.style.height = `${Math.min(input.scrollHeight, 240)}px`
}

function draw(current: State) {
  document.getElementById("title")!.textContent =
    current.view === "history" ? "Chat history" : current.title || "New chat"
  drawBanner(current)
  const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40
  body.innerHTML = current.view === "history" ? history(current) : conversation(current)
  if (current.view === "chat" && atBottom) body.scrollTop = body.scrollHeight
  document.getElementById("pending")!.innerHTML =
    current.permissions.map(permission).join("") + current.forms.map(form).join("")
  document.getElementById("chips")!.innerHTML = current.attachments
    .map(
      (item) =>
        `<span class="chip" title="${escape(item.path)}">${escape(item.label)}<button data-action="unattach" data-id="${item.id}" title="Remove">×</button></span>`,
    )
    .join("")
  document.getElementById("changes")!.innerHTML = current.changes.length
    ? `<details class="changes" data-key="changes" ${open("changes", false)}><summary>${current.changes.length} file${current.changes.length === 1 ? "" : "s"} changed</summary>${current.changes
        .map(
          (change) =>
            `<a class="change" data-action="diff" data-file="${escape(change.file)}"><span>${escape(change.file)}</span><span class="add">+${change.additions}</span><span class="del">−${change.deletions}</span></a>`,
        )
        .join("")}</details>`
    : ""
  options(
    agentSelect,
    current.agents.map((agent) => ({ value: agent.id, label: agent.label, title: agent.detail })),
    current.agent,
  )
  options(
    modelSelect,
    current.models.length
      ? current.models.map((model) => ({ value: model.id, label: model.label, title: model.detail }))
      : [{ value: "", label: "No models" }],
    current.model ?? "",
  )
  sendButton.textContent = current.running ? "Stop" : "Send"
  sendButton.classList.toggle("stop", current.running)
  const ready = current.connection.status === "ready"
  input.disabled = !ready
  sendButton.disabled = !ready
}

function drawBanner(current: State) {
  const banner = document.getElementById("banner")!
  if (current.connection.status === "connecting") {
    banner.innerHTML = `<div class="banner">Starting RockyCoder…</div>`
    return
  }
  if (current.connection.status === "error") {
    banner.innerHTML = `<div class="banner error"><div>Can't reach the RockyCoder service.</div><pre>${escape(current.connection.message ?? "")}</pre>
      <div class="buttons"><button class="primary" data-action="reconnect">Retry</button><button data-action="setup">Set up endpoints</button></div></div>`
    return
  }
  banner.innerHTML = ""
}

function history(current: State) {
  if (current.sessions.length === 0) return `<div class="empty">No chats in this folder yet.</div>`
  return `<div class="history">${current.sessions
    .map(
      (session) =>
        `<div class="session ${session.id === current.sessionID ? "active" : ""}" data-action="open-session" data-id="${session.id}">
          <div><div class="name">${escape(session.title)}</div><div class="when">${new Date(session.updated).toLocaleString()}</div></div>
          <button class="icon" data-action="delete-session" data-id="${session.id}" title="Delete chat">🗑</button></div>`,
    )
    .join("")}</div>`
}

function conversation(current: State) {
  if (current.messages.length === 0)
    return `<div class="empty"><h2>RockyCoder</h2><p>Ask about this project, or tell it what to change. It reads files, edits them and runs commands, asking first where your rules say so.</p>
      <p class="hint">Select code and press <kbd>Ctrl+Alt+K</kbd> to add it to the chat. Use ✦ to create an agent for a task.</p></div>`
  const last = current.messages.at(-1)
  const thinking =
    current.running && (last?.type !== "assistant" || last.blocks.length === 0)
      ? `<div class="thinking">Thinking…</div>`
      : ""
  return current.messages.map(message).join("") + thinking
}

function message(item: Message) {
  if (item.type === "notice") return `<div class="notice">${escape(item.text)}</div>`
  if (item.type === "user")
    return `<div class="message user">${markdown(item.text)}${item.files.map((file) => `<span class="chip">${escape(file.name)}</span>`).join("")}</div>`
  const blocks = item.blocks.map((block, index) => blockHTML(block, `${item.id}:${index}`)).join("")
  const error = item.error ? `<div class="error-text">${escape(item.error)}</div>` : ""
  return `<div class="message assistant">${blocks}${error}</div>`
}

function blockHTML(block: Block, key: string) {
  if (block.type === "text") return markdown(block.text)
  if (block.type === "reasoning")
    return block.text.trim()
      ? `<details class="reasoning" data-key="${key}" ${open(key, !block.done)}><summary>${block.done ? "Thought" : "Thinking…"}</summary>${markdown(block.text)}</details>`
      : ""
  return tool(block.name, block.state, block.id)
}

/** Patches shown in the chat, by key, so a button can send its patch back without putting it in the page twice. */
const patches = new Map<string, string>()

function patchFor(key: string) {
  return patches.get(key) ?? ""
}

function tool(name: string, state: ToolState, id: string) {
  const input = state.status === "streaming" ? {} : state.input
  const status = state.status === "completed" ? "done" : state.status === "error" ? "failed" : "running"
  const files = state.status === "completed" ? filePatches(state.metadata?.files) : []
  const title = toolTitle(name, input)
  const detail =
    state.status === "error"
      ? `<pre class="error-text">${escape(state.error)}</pre>`
      : files.length
        ? files.map((file, index) => patchView(file, `${id}:${index}`, false)).join("")
        : state.status === "completed" && state.output.trim()
          ? `<pre class="output">${escape(clip(state.output))}</pre>`
          : ""
  const key = `tool:${id}`
  return `<details class="tool ${status}" data-key="${key}" ${open(key, files.length > 0 || state.status === "error")}>
    <summary><span class="dot"></span><span class="tool-name">${escape(name)}</span> ${title}</summary>${detail}</details>`
}

function toolTitle(name: string, input: Record<string, unknown>) {
  const file = [input.filePath, input.path, input.file].find((value): value is string => typeof value === "string")
  if (file) return `<a class="path" data-action="open-file" data-path="${escape(file)}">${escape(file)}</a>`
  const command = [input.command, input.cmd].find((value): value is string => typeof value === "string")
  if (command) return `<code>${escape(command.length > 120 ? `${command.slice(0, 120)}…` : command)}</code>`
  const query = [input.pattern, input.query, input.description, input.url].find(
    (value): value is string => typeof value === "string",
  )
  return query
    ? `<span class="muted">${escape(query)}</span>`
    : name === "execute"
      ? `<span class="muted">code</span>`
      : ""
}

function patchView(
  file: { file: string; patch: string; additions: number; deletions: number },
  key: string,
  proposed: boolean,
) {
  patches.set(key, file.patch)
  const lines = file.patch
    .split("\n")
    .filter(
      (line) =>
        !line.startsWith("---") && !line.startsWith("+++") && !line.startsWith("Index:") && !line.startsWith("====="),
    )
    .slice(0, 400)
    .map(
      (line) =>
        `<div class="${line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : line.startsWith("@@") ? "hunk" : ""}">${escape(line) || " "}</div>`,
    )
    .join("")
  return `<div class="patch"><div class="patch-head"><a class="path" data-action="open-file" data-path="${escape(file.file)}">${escape(file.file)}</a>
    <span class="add">+${file.additions}</span><span class="del">−${file.deletions}</span>
    <button data-action="patch" data-file="${escape(file.file)}" data-key="${key}" data-proposed="${proposed}">Open diff</button></div><div class="lines">${lines}</div></div>`
}

function permission(item: Permission) {
  const what = item.message ?? `${item.action}: ${item.resources.join(", ")}`
  return `<div class="card permission"><div class="card-title">Allow ${escape(item.action)}?</div><div class="card-text">${escape(what)}</div>
    ${item.files.map((file, index) => patchView(file, `perm:${item.id}:${index}`, true)).join("")}
    <div class="buttons"><button class="primary" data-action="permission" data-id="${item.id}" data-decision="once">Allow once</button>
    ${item.canSave ? `<button data-action="permission" data-id="${item.id}" data-decision="always">Always allow</button>` : ""}
    <button data-action="permission" data-id="${item.id}" data-decision="reject">Deny</button></div></div>`
}

function form(item: Form) {
  return `<form class="card form" data-form="${item.id}"><div class="card-title">${escape(item.title)}</div>
    ${item.fields.map(field).join("")}
    <div class="buttons"><button type="button" class="primary" data-action="form" data-id="${item.id}">Answer</button><button type="button" data-action="cancel-form" data-id="${item.id}">Skip</button></div></form>`
}

function field(item: FormField) {
  const label = `<div class="field-title">${escape(item.title)}${item.required ? " *" : ""}</div>${item.description ? `<div class="muted">${escape(item.description)}</div>` : ""}`
  const name = `name="${escape(item.key)}" data-kind="${item.kind}"`
  if (item.kind === "boolean")
    return `<label class="field check"><input type="checkbox" ${name} ${item.default === true ? "checked" : ""}> ${label}</label>`
  if (item.kind === "choice")
    return `<div class="field">${label}${item.options
      .map(
        (option) =>
          `<label class="check"><input type="radio" ${name} value="${escape(option.value)}" ${item.default === option.value ? "checked" : ""}> ${escape(option.label)}</label>`,
      )
      .join("")}</div>`
  if (item.kind === "multi") {
    const chosen = Array.isArray(item.default) ? item.default : []
    return `<div class="field">${label}${item.options
      .map(
        (option) =>
          `<label class="check"><input type="checkbox" ${name} value="${escape(option.value)}" ${chosen.includes(option.value) ? "checked" : ""}> ${escape(option.label)}</label>`,
      )
      .join("")}</div>`
  }
  return `<label class="field">${label}<input type="${item.kind === "number" ? "number" : "text"}" ${name} value="${escape(String(item.default ?? ""))}"></label>`
}

function submitForm(id: string) {
  const element = document.querySelector<HTMLFormElement>(`form[data-form="${CSS.escape(id)}"]`)
  const item = state?.forms.find((entry) => entry.id === id)
  if (!element || !item) return
  const answer: Record<string, string | number | boolean | string[]> = {}
  for (const entry of item.fields) {
    const inputs = [...element.querySelectorAll<HTMLInputElement>(`[name="${CSS.escape(entry.key)}"]`)]
    if (entry.kind === "boolean") answer[entry.key] = inputs[0]?.checked ?? false
    if (entry.kind === "multi") answer[entry.key] = inputs.filter((box) => box.checked).map((box) => box.value)
    if (entry.kind === "choice") {
      const picked = inputs.find((box) => box.checked)
      if (picked) answer[entry.key] = picked.value
    }
    if (entry.kind === "number" && inputs[0]?.value) answer[entry.key] = Number(inputs[0].value)
    if (entry.kind === "text" && inputs[0]?.value) answer[entry.key] = inputs[0].value
  }
  send({ type: "form", id, answer })
}

function filePatches(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item): item is { file: string; patch: string; additions: number; deletions: number } =>
      typeof item === "object" && item !== null && typeof item.file === "string" && typeof item.patch === "string",
  )
}

function options(select: HTMLSelectElement, items: { value: string; label: string; title?: string }[], value: string) {
  const html = items
    .map(
      (item) =>
        `<option value="${escape(item.value)}" title="${escape(item.title ?? "")}">${escape(item.label)}</option>`,
    )
    .join("")
  if (select.dataset.html !== html) {
    select.innerHTML = html
    select.dataset.html = html
  }
  select.value = value
}

function open(key: string, fallback: boolean) {
  return (toggled.get(key) ?? fallback) ? "open" : ""
}

function markdown(text: string) {
  const cached = markdownCache.get(text)
  if (cached !== undefined) return cached
  const html = `<div class="markdown">${DOMPurify.sanitize(marked.parse(text, { async: false }))}</div>`
  if (markdownCache.size > 500) markdownCache.clear()
  markdownCache.set(text, html)
  return html
}

function clip(text: string) {
  return text.length > 8000 ? `${text.slice(0, 8000)}\n… (${text.length - 8000} more characters)` : text
}

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
}
