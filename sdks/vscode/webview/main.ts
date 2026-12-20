import DOMPurify from "dompurify"
import { marked } from "marked"
import type {
  Command,
  FilePatch,
  Form,
  FormField,
  Message,
  Mode,
  Permission,
  Request,
  State,
  ToolState,
  Update,
} from "../src/protocol"

declare function acquireVsCodeApi(): {
  postMessage(message: Request): void
  getState(): unknown
  setState(value: unknown): void
}

const vscode = acquireVsCodeApi()
const send = (request: Request) => vscode.postMessage(request)

marked.setOptions({ gfm: true, breaks: false })

const modes: Record<Mode, { label: string; icon: string; hint: string }> = {
  ask: { label: "Ask before edits", icon: "shield", hint: "RockyCode asks before each edit" },
  auto: { label: "Edit automatically", icon: "run-all", hint: "RockyCode edits files without asking" },
  plan: { label: "Plan mode", icon: "checklist", hint: "RockyCode explores and plans without editing" },
}

/** A Codicon, VS Code's own icon font, bundled with the extension. Buttons carry the label for screen readers. */
function icon(name: string, extra = "") {
  return `<i class="codicon codicon-${name}${extra ? ` ${extra}` : ""}" aria-hidden="true"></i>`
}
const modeOrder: Mode[] = ["ask", "auto", "plan"]

/** images/logo.svg, inline: the page may only load the bundled script and stylesheet. */
const logo = `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 256 256"> <defs> <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"> <stop offset="0" stop-color="#22C1EE"/> <stop offset="0.5" stop-color="#3B82F6"/> <stop offset="1" stop-color="#4F46E5"/> </linearGradient> <linearGradient id="rockLight" x1="0" y1="0" x2="0" y2="1"> <stop offset="0" stop-color="#F5FAFF"/> <stop offset="1" stop-color="#D6E4F7"/> </linearGradient> </defs> <rect x="8" y="8" width="240" height="240" rx="56" fill="url(#bg)"/> <path d="M58 184 L82 104 L122 70 L168 84 L200 132 L198 184 Z" fill="url(#rockLight)"/> <path d="M122 70 L140 118 L82 104 Z" fill="#FFFFFF" opacity="0.9"/> <path d="M140 118 L200 132 L168 84 Z" fill="#C7D9F2"/> <path d="M58 184 L82 104 L140 118 L118 184 Z" fill="#E8F0FB"/> <path d="M118 184 L140 118 L200 132 L198 184 Z" fill="#BFD2EE"/> <path d="M108 140 L90 156 L108 172" fill="none" stroke="#2F4FD8" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/> <path d="M148 140 L166 156 L148 172" fill="none" stroke="#2F4FD8" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/> <path d="M134 134 L122 178" fill="none" stroke="#2F4FD8" stroke-width="9" stroke-linecap="round"/> <g transform="translate(190 62)" fill="#F5FAFF"> <path d="M0 -20 L5 -5 L20 0 L5 5 L0 20 L-5 5 L-20 0 L-5 -5 Z"/> </g> </svg> `

const app = document.getElementById("app")!
app.innerHTML = `
  <header class="bar">
    <button class="title-button" data-action="history" title="Earlier chats" aria-label="Earlier chats"><span id="title">New chat</span>${icon("chevron-down", "caret")}</button>
    <span class="spacer"></span>
    <button class="icon" data-action="agent-create" title="Create an agent from a description" aria-label="Create an agent">${icon("robot")}</button>
    <button class="icon" data-action="tab" title="Open in a new tab" aria-label="Open in a new tab">${icon("link-external")}</button>
    <button class="icon" data-action="new" title="New chat (Ctrl+Shift+Esc)" aria-label="New chat">${icon("add")}</button>
  </header>
  <div id="banner"></div>
  <main id="body"></main>
  <section id="pending"></section>
  <footer class="dock">
    <div id="rewound"></div>
    <div id="menu" class="menu" hidden></div>
    <div class="composer" id="composer">
      <div id="chips" class="chips"></div>
      <textarea id="input" rows="1" placeholder="Ask RockyCode anything. @ to mention files, / for commands"></textarea>
      <div class="toolbar">
        <button id="mode" class="mode" data-action="mode" title="Switch mode (Shift+Tab)"></button>
        <select id="agent" class="pick" title="Agent" aria-label="Agent"></select>
        <span class="spacer"></span>
        <span id="meter" class="meter"></span>
        <button class="icon small" data-action="mention" title="Mention a file (@)" aria-label="Mention a file">${icon("mention")}</button>
        <button class="icon small slash" data-action="slash" title="Commands (/)" aria-label="Commands">/</button>
        <button class="icon small" data-action="attach" title="Attach files or images" aria-label="Attach files">${icon("attach")}</button>
        <select id="model" class="pick" title="Model" aria-label="Model"></select>
        <button id="send" class="send" data-action="send" title="Send (Enter)" aria-label="Send">${icon("arrow-up")}</button>
      </div>
    </div>
    <div id="changes"></div>
  </footer>`

const body = document.getElementById("body")!
const input = document.getElementById("input") as HTMLTextAreaElement
const sendButton = document.getElementById("send") as HTMLButtonElement
const agentSelect = document.getElementById("agent") as HTMLSelectElement
const modelSelect = document.getElementById("model") as HTMLSelectElement
const menu = document.getElementById("menu")!

/** Rendered Markdown by source text: streaming re-renders the same text many times. */
const markdownCache = new Map<string, string>()
/** Disclosure blocks the user opened or closed, so re-rendering keeps them as they were. */
const toggled = new Map<string, boolean>()
/** Patches shown in the chat, by key, so a button can send its patch back without putting it in the page twice. */
const patches = new Map<string, string>()
/** Files picked with `@` for the prompt being written. */
const mentions = new Set<string>()
/** Earlier prompts, for ↑ in an empty input box. */
const sent: string[] = []
let recall = -1
let state: State | undefined
let runningSince: number | undefined

type Item = { readonly label: string; readonly detail?: string; readonly badge?: string; readonly pick: () => void }
let popup: { kind: "@" | "/"; start: number; items: Item[]; index: number } | undefined
let searchToken = 0
let searchTimer: ReturnType<typeof setTimeout> | undefined

window.addEventListener("message", (event: MessageEvent<Update>) => {
  const update = event.data
  if (update.type === "focus") return input.focus()
  if (update.type === "draft") {
    input.value = update.text
    grow()
    input.focus()
    return
  }
  if (update.type === "files") {
    if (!popup || popup.kind !== "@" || update.token !== searchToken) return
    popup.items = update.results.map((entry) => ({
      label: entry.path,
      badge: entry.directory ? "folder" : undefined,
      pick: () => insertMention(entry.path),
    }))
    popup.index = 0
    return drawMenu()
  }
  if (update.state.running && !state?.running) runningSince = Date.now()
  if (!update.state.running) runningSince = undefined
  state = update.state
  draw(state)
})

setInterval(() => {
  const timer = document.getElementById("elapsed")
  if (timer && runningSince) timer.textContent = `${Math.round((Date.now() - runningSince) / 1000)}s`
}, 1000)

input.addEventListener("keydown", (event) => {
  if (popup && popup.items.length) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      popup.index = (popup.index + (event.key === "ArrowDown" ? 1 : popup.items.length - 1)) % popup.items.length
      return drawMenu()
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault()
      return popup.items[popup.index]?.pick()
    }
  }
  if (event.key === "Escape") {
    if (popup) return closeMenu()
    if (state?.running) return send({ type: "stop" })
  }
  if (event.key === "Tab" && event.shiftKey) {
    event.preventDefault()
    return cycleMode()
  }
  if (event.key === "ArrowUp" && !input.value && sent.length) {
    event.preventDefault()
    recall = recall === -1 ? sent.length - 1 : Math.max(0, recall - 1)
    input.value = sent[recall] ?? ""
    return grow()
  }
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return
  event.preventDefault()
  submit()
})
input.addEventListener("input", () => {
  grow()
  recall = -1
  updateMenu()
})
input.addEventListener("click", updateMenu)
input.addEventListener("blur", () => setTimeout(closeMenu, 150))
input.addEventListener("paste", (event) => {
  const files = [...(event.clipboardData?.files ?? [])]
  if (files.length === 0) return
  event.preventDefault()
  for (const file of files) void attachFile(file)
})
document.addEventListener("dragover", (event) => event.preventDefault())
document.addEventListener("drop", (event) => {
  event.preventDefault()
  const uris = (event.dataTransfer?.getData("text/uri-list") ?? "")
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#"))
  if (uris.length) return send({ type: "dropUris", uris })
  for (const file of event.dataTransfer?.files ?? []) void attachFile(file)
})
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

document.addEventListener("mousedown", (event) => {
  // Picking from the menu must not blur the input first.
  if ((event.target as HTMLElement).closest(".menu")) event.preventDefault()
})

document.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-action]")
  if (!target) return
  const data = target.dataset
  switch (data.action) {
    case "history":
      return send({ type: "view", view: state?.view === "history" ? "chat" : "history" })
    case "new":
      return send({ type: "newChat" })
    case "tab":
      return send({ type: "openInTab" })
    case "agent-create":
      return send({ type: "createAgent" })
    case "mode":
      return cycleMode()
    case "send":
      return state?.running && !input.value.trim() ? send({ type: "stop" }) : submit()
    case "mention":
      return startToken("@")
    case "slash":
      return startToken("/")
    case "attach":
      return send({ type: "attachFile" })
    case "unattach":
      return send({ type: "removeAttachment", id: data.id! })
    case "toggle-editor":
      return send({ type: "toggleEditor" })
    case "menu-pick":
      return popup?.items[Number(data.index)]?.pick()
    case "open-session":
      return send({ type: "openSession", id: data.id! })
    case "delete-session":
      event.stopPropagation()
      return send({ type: "deleteSession", id: data.id! })
    case "rewind":
      return send({ type: "rewind", messageID: data.id! })
    case "undo-rewind":
      return send({ type: "undoRewind" })
    case "fork":
      return send({ type: "fork", messageID: data.id! })
    case "copy":
      return void navigator.clipboard.writeText(copyText(data.id!))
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
        patch: patches.get(data.key!) ?? "",
        proposed: data.proposed === "true",
      })
    case "suggest":
      input.value = data.text ?? ""
      grow()
      return input.focus()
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
  closeMenu()
  const command = /^\/(\S+)\s*([\s\S]*)$/.exec(text.trim())
  const known = command && state?.commands.find((item) => item.name === command[1])
  if (command && known) send({ type: "command", name: known.name, text: command[2] ?? "" })
  else send({ type: "send", text, mentions: [...mentions].filter((path) => text.includes(`@${path}`)) })
  sent.push(text)
  recall = -1
  mentions.clear()
  input.value = ""
  grow()
}

function cycleMode() {
  const current = state?.mode ?? "ask"
  send({ type: "mode", mode: modeOrder[(modeOrder.indexOf(current) + 1) % modeOrder.length]! })
}

async function attachFile(file: File) {
  const buffer = new Uint8Array(await file.arrayBuffer())
  let binary = ""
  for (let index = 0; index < buffer.length; index += 0x8000)
    binary += String.fromCharCode(...buffer.subarray(index, index + 0x8000))
  const name =
    file.name && file.name !== "image.png" ? file.name : `pasted-${Date.now()}.${file.type.split("/")[1] ?? "bin"}`
  send({ type: "paste", name, mime: file.type, data: btoa(binary) })
}

function grow() {
  input.style.height = "auto"
  input.style.height = `${Math.min(input.scrollHeight, 260)}px`
}

// ---- @ and / menus ----

function startToken(kind: "@" | "/") {
  const caret = input.selectionStart
  const before = input.value.slice(0, caret)
  const prefix = kind === "/" ? "" : before && !/\s$/.test(before) ? " " : ""
  if (kind === "/") input.value = `/${input.value.startsWith("/") ? input.value.slice(1) : input.value}`
  else input.value = `${before}${prefix}@${input.value.slice(caret)}`
  const position = kind === "/" ? 1 : caret + prefix.length + 1
  input.focus()
  input.setSelectionRange(position, position)
  updateMenu()
}

function updateMenu() {
  const caret = input.selectionStart
  const before = input.value.slice(0, caret)
  const slash = /^\/(\S*)$/.exec(before)
  if (slash) {
    const query = (slash[1] ?? "").toLowerCase()
    const items = (state?.commands ?? [])
      .filter((item) => item.name.toLowerCase().includes(query))
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(query)) - Number(!b.name.toLowerCase().startsWith(query)))
      .map((item) => commandItem(item))
    popup = { kind: "/", start: 0, items, index: 0 }
    return drawMenu()
  }
  const mention = /(^|\s)@([^\s@]*)$/.exec(before)
  if (!mention) return closeMenu()
  const query = mention[2] ?? ""
  const start = caret - query.length - 1
  if (popup?.kind !== "@" || popup.start !== start) popup = { kind: "@", start, items: [], index: 0 }
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    searchToken += 1
    send({ type: "searchFiles", query, token: searchToken })
  }, 100)
  drawMenu()
}

function commandItem(item: Command): Item {
  return {
    label: `/${item.name}`,
    detail: item.description,
    badge: item.kind === "builtin" ? undefined : item.kind,
    pick: () => {
      closeMenu()
      // Built-ins with nothing to add run right away; the rest wait for their text.
      if (item.kind === "builtin") {
        input.value = ""
        grow()
        return send({ type: "command", name: item.name, text: "" })
      }
      input.value = `/${item.name} `
      grow()
      input.focus()
    },
  }
}

function insertMention(path: string) {
  if (!popup) return
  const caret = input.selectionStart
  const text = `@${path} `
  input.value = input.value.slice(0, popup.start) + text + input.value.slice(caret)
  const position = popup.start + text.length
  input.setSelectionRange(position, position)
  mentions.add(path)
  closeMenu()
  input.focus()
  grow()
}

function drawMenu() {
  if (!popup) return closeMenu()
  menu.hidden = false
  if (popup.items.length === 0) {
    menu.innerHTML = `<div class="menu-empty">${popup.kind === "@" ? "Searching files…" : "No matching commands"}</div>`
    return
  }
  const active = popup.index
  menu.innerHTML = popup.items
    .slice(0, 40)
    .map(
      (item, index) =>
        `<div class="menu-item ${index === active ? "active" : ""}" data-action="menu-pick" data-index="${index}">
          <span class="menu-label">${escape(item.label)}</span>${item.badge ? `<span class="badge">${escape(item.badge)}</span>` : ""}
          ${item.detail ? `<span class="menu-detail">${escape(item.detail)}</span>` : ""}</div>`,
    )
    .join("")
  menu.querySelector(".active")?.scrollIntoView({ block: "nearest" })
}

function closeMenu() {
  popup = undefined
  menu.hidden = true
}

// ---- rendering ----

function draw(current: State) {
  document.getElementById("title")!.textContent =
    current.view === "history" ? "Earlier chats" : current.title || "New chat"
  drawBanner(current)
  const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 60
  body.innerHTML = current.view === "history" ? history(current) : conversation(current)
  if (current.view === "chat" && atBottom) body.scrollTop = body.scrollHeight
  document.getElementById("pending")!.innerHTML =
    current.permissions.map(permission).join("") + current.forms.map(form).join("")
  document.getElementById("rewound")!.innerHTML = current.rewound
    ? `<div class="rewound">${icon("discard")} Rewound. Later messages and their file changes are undone; send to continue from here. <button class="link" data-action="undo-rewind">Undo</button></div>`
    : ""
  document.getElementById("chips")!.innerHTML = chips(current)
  document.getElementById("changes")!.innerHTML = changes(current)
  const mode = modes[current.mode]
  const modeButton = document.getElementById("mode")!
  modeButton.innerHTML = `${icon(mode.icon)}<span class="label">${mode.label}</span>`
  modeButton.setAttribute("aria-label", `Mode: ${mode.label}`)
  modeButton.title = `${mode.hint}. Shift+Tab to switch`
  modeButton.className = `mode ${current.mode}`
  document.getElementById("meter")!.innerHTML = meter(current)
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
  sendButton.innerHTML = icon(current.running ? "debug-stop" : "arrow-up")
  sendButton.title = current.running ? "Stop (Esc)" : "Send (Enter)"
  sendButton.setAttribute("aria-label", current.running ? "Stop" : "Send")
  sendButton.classList.toggle("stop", current.running)
  const ready = current.connection.status === "ready"
  input.disabled = !ready
  sendButton.disabled = !ready
}

function drawBanner(current: State) {
  const banner = document.getElementById("banner")!
  if (current.connection.status === "connecting") {
    banner.innerHTML = `<div class="banner">${icon("loading", "codicon-modifier-spin")} Starting RockyCode…</div>`
    return
  }
  if (current.connection.status === "error") {
    banner.innerHTML = `<div class="banner error"><div><b>Can't reach the RockyCode service.</b></div><pre>${escape(current.connection.message ?? "")}</pre>
      <div class="buttons"><button class="primary" data-action="reconnect">Retry</button><button data-action="setup">Set up endpoints</button></div></div>`
    return
  }
  banner.innerHTML = ""
}

function chips(current: State) {
  const editor = current.editor
  const lines = editor?.range
    ? ` <span class="muted">· ${editor.range.end - editor.range.start + 1} line${editor.range.end === editor.range.start ? "" : "s"}</span>`
    : ""
  const editorChip = editor
    ? `<button class="chip editor ${current.includeEditor ? "" : "off"}" data-action="toggle-editor" title="${
        current.includeEditor ? "Sent with your next message. Click to leave it out" : "Not sent. Click to include it"
      }">${icon(current.includeEditor ? "eye" : "eye-closed")} ${escape(editor.label.replace(/:\d+-\d+$/, ""))}${lines}</button>`
    : ""
  return (
    editorChip +
    current.attachments
      .map(
        (item) =>
          `<span class="chip" title="${escape(item.path)}">${icon(/\.(png|jpe?g|gif|webp|bmp)$/i.test(item.path) ? "file-media" : "file")} ${escape(item.label)}<button data-action="unattach" data-id="${item.id}" title="Remove" aria-label="Remove ${escape(item.label)}">${icon("close")}</button></span>`,
      )
      .join("")
  )
}

function changes(current: State) {
  if (!current.changes.length) return ""
  const additions = current.changes.reduce((sum, change) => sum + change.additions, 0)
  const deletions = current.changes.reduce((sum, change) => sum + change.deletions, 0)
  const count = current.changes.length
  return `<details class="changes" data-key="changes" ${open("changes", false)}><summary>${icon("chevron-right", "chevron")}${count} file${
    count === 1 ? "" : "s"
  } changed <span class="add">+${additions}</span> <span class="del">−${deletions}</span></summary>${current.changes
    .map(
      (change) =>
        `<a class="change" data-action="diff" data-file="${escape(change.file)}" title="Show diff"><span>${escape(change.file)}</span><span class="add">+${change.additions}</span><span class="del">−${change.deletions}</span></a>`,
    )
    .join("")}</details>`
}

function meter(current: State) {
  const context = current.context
  if (!context) return ""
  if (!context.limit)
    return `<span title="${context.used.toLocaleString()} tokens in context">${compact(context.used)}</span>`
  const share = Math.min(1, context.used / context.limit)
  const color = share > 0.85 ? "var(--rc-danger)" : share > 0.6 ? "var(--rc-warn)" : "var(--rc-accent)"
  const ring = `<svg width="14" height="14" viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" fill="none" stroke="var(--rc-line)" stroke-width="5"/>
    <circle cx="18" cy="18" r="15" fill="none" stroke="${color}" stroke-width="5" stroke-dasharray="${(share * 94.2).toFixed(1)} 94.2" transform="rotate(-90 18 18)"/></svg>`
  return `<span title="${context.used.toLocaleString()} of ${context.limit.toLocaleString()} tokens in context${
    share > 0.6 ? ". /compact frees space" : ""
  }">${ring} ${Math.round(share * 100)}%</span>`
}

function history(current: State) {
  const back = `<button class="link back" data-action="history">${icon("arrow-left")} Back to chat</button>`
  if (current.sessions.length === 0) return `${back}<div class="empty"><p>No chats in this folder yet.</p></div>`
  return `${back}<div class="history">${current.sessions
    .map(
      (session) =>
        `<div class="session ${session.id === current.sessionID ? "active" : ""}" data-action="open-session" data-id="${session.id}">
          <div class="session-text"><div class="name">${escape(session.title)}</div><div class="when">${ago(session.updated)}</div></div>
          <button class="icon small" data-action="delete-session" data-id="${session.id}" title="Delete chat" aria-label="Delete chat">${icon("trash")}</button></div>`,
    )
    .join("")}</div>`
}

function conversation(current: State) {
  if (current.messages.length === 0)
    return `<div class="welcome"><div class="logo">${logo}</div><h2>What can I help you build?</h2>
      <p class="muted">RockyCode runs on your company's own models. It reads your project, edits files and runs commands, and asks first where your rules say so.</p>
      <div class="suggestions">
        ${suggestion("Explain how this project is structured")}
        ${suggestion("Find and fix the bug in the selected code")}
        ${suggestion("Write unit tests for the open file")}
        ${suggestion("/agents")}
      </div>
      <p class="hint"><kbd>@</kbd> mention files · <kbd>/</kbd> commands · <kbd>Shift+Tab</kbd> switch mode · <kbd>Ctrl+Alt+K</kbd> send selection</p></div>`
  const last = current.messages.at(-1)
  const seconds = runningSince ? Math.round((Date.now() - runningSince) / 1000) : 0
  const working = current.running
    ? `<div class="working">${icon("loading", "codicon-modifier-spin")} ${
        last?.type === "assistant" && last.blocks.length ? "Working" : "Thinking"
      }… <span class="muted">(<span id="elapsed">${seconds}s</span> · esc to interrupt)</span></div>`
    : ""
  return current.messages.map(message).join("") + working
}

function suggestion(text: string) {
  return `<button class="suggestion" data-action="suggest" data-text="${escape(text)}">${escape(text)}</button>`
}

function message(item: Message) {
  if (item.type === "notice") return `<div class="notice">${escape(item.text)}</div>`
  if (item.type === "user") {
    const actions = item.id.startsWith("local:")
      ? ""
      : `<div class="actions">
          <button class="icon small" data-action="rewind" data-id="${item.id}" title="Rewind: go back to before this message and undo its file changes" aria-label="Rewind">${icon("discard")}</button>
          <button class="icon small" data-action="fork" data-id="${item.id}" title="Fork: new chat from before this message" aria-label="Fork">${icon("repo-forked")}</button>
          <button class="icon small" data-action="copy" data-id="${item.id}" title="Copy" aria-label="Copy">${icon("copy")}</button></div>`
    const files = item.files.length
      ? `<div class="files">${item.files.map((file) => `<span class="chip">${escape(file.name)}</span>`).join("")}</div>`
      : ""
    return `<div class="message user">${actions}<div class="user-text">${escape(item.text)}</div>${files}</div>`
  }
  const blocks = item.blocks
    .map((block, index) => {
      const key = `${item.id}:${index}`
      if (block.type === "text") return block.text.trim() ? `<div class="text">${markdown(block.text)}</div>` : ""
      if (block.type === "reasoning")
        return block.text.trim()
          ? `<details class="thinking" data-key="${key}" ${open(key, false)}><summary>${icon("lightbulb")} ${block.done ? "Thought" : "Thinking…"}</summary>${markdown(block.text)}</details>`
          : ""
      return tool(block.name, block.state, block.id)
    })
    .join("")
  const error = item.error
    ? `<div class="step"><span class="dot failed"></span><span class="error-text">${escape(item.error)}</span></div>`
    : ""
  return `<div class="message assistant">${blocks}${error}</div>`
}

function tool(name: string, state: ToolState, id: string) {
  const input = state.status === "streaming" ? {} : state.input
  const status = state.status === "completed" ? "done" : state.status === "error" ? "failed" : "running"
  const files = state.status === "completed" ? filePatches(state.metadata?.files) : []
  const key = `tool:${id}`
  const summary = toolSummary(state, files)
  const detail =
    state.status === "error"
      ? `<pre class="error-text">${escape(state.error)}</pre>`
      : files.length
        ? files.map((file, index) => patchView(file, `${id}:${index}`, false)).join("")
        : state.status === "completed" && state.output.trim()
          ? `<pre class="output">${escape(clip(state.output))}</pre>`
          : ""
  const head = `<span class="dot ${status}"></span><span class="tool-name">${escape(toolLabel(name))}</span>${toolTarget(name, input)}`
  const result = summary ? `<div class="result">${summary}</div>` : ""
  if (!detail) return `<div class="step">${head}${result}</div>`
  return `<details class="step" data-key="${key}" ${open(key, files.length > 0 || state.status === "error")}><summary>${head}${result}</summary>${detail}</details>`
}

function toolLabel(name: string) {
  const labels: Record<string, string> = {
    read: "Read",
    edit: "Edit",
    write: "Write",
    multiedit: "Edit",
    patch: "Edit",
    apply_patch: "Edit",
    shell: "Bash",
    bash: "Bash",
    grep: "Search",
    glob: "Find",
    list: "List",
    task: "Agent",
    subagent: "Agent",
    execute: "Run",
    todowrite: "Update todos",
    webfetch: "Fetch",
  }
  return labels[name] ?? name.charAt(0).toUpperCase() + name.slice(1)
}

function toolTarget(name: string, input: Record<string, unknown>) {
  const file = [input.filePath, input.path, input.file].find((value): value is string => typeof value === "string")
  if (file) return `(<a class="path" data-action="open-file" data-path="${escape(file)}">${escape(short(file))}</a>)`
  const command = [input.command, input.cmd].find((value): value is string => typeof value === "string")
  if (command) return `(<code>${escape(command.length > 100 ? `${command.slice(0, 100)}…` : command)}</code>)`
  const query = [input.pattern, input.query, input.description, input.prompt, input.url].find(
    (value): value is string => typeof value === "string",
  )
  if (query) return `(<span class="muted">${escape(query.length > 100 ? `${query.slice(0, 100)}…` : query)}</span>)`
  return name === "execute" ? `<span class="muted">code</span>` : ""
}

function toolSummary(state: ToolState, files: FilePatch[]) {
  if (state.status === "error") return `<span class="error-text">Failed</span>`
  if (state.status !== "completed") return ""
  if (files.length)
    return files
      .map(
        (file) =>
          `${escape(short(file.file))} <span class="add">+${file.additions}</span> <span class="del">−${file.deletions}</span>`,
      )
      .join(", ")
  const lines = state.output.trim() ? state.output.trim().split("\n").length : 0
  return lines ? `<span class="muted">${lines} line${lines === 1 ? "" : "s"}</span>` : `<span class="muted">Done</span>`
}

function patchView(file: FilePatch, key: string, proposed: boolean) {
  patches.set(key, file.patch)
  const lines = file.patch
    .split("\n")
    .filter((line) => !/^(---|\+\+\+|Index:|=====|diff --git|index )/.test(line))
    .slice(0, 400)
    .map(
      (line) =>
        `<div class="${line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : line.startsWith("@@") ? "hunk" : ""}">${escape(line) || " "}</div>`,
    )
    .join("")
  return `<div class="patch"><div class="patch-head"><a class="path" data-action="open-file" data-path="${escape(file.file)}">${escape(file.file)}</a>
    <span class="add">+${file.additions}</span><span class="del">−${file.deletions}</span>
    <button class="link" data-action="patch" data-file="${escape(file.file)}" data-key="${key}" data-proposed="${proposed}">Open diff ${icon("link-external")}</button></div><div class="lines">${lines}</div></div>`
}

function permission(item: Permission) {
  const what = item.message ?? `${item.action}: ${item.resources.join(", ")}`
  const verb =
    item.files.length || ["edit", "write", "patch", "apply_patch", "multiedit"].includes(item.action)
      ? "make this edit"
      : ["shell", "bash"].includes(item.action)
        ? "run this command"
        : `use ${item.action}`
  const always = item.canSave
    ? `<button class="choice" data-action="permission" data-id="${item.id}" data-decision="always"><kbd>2</kbd> Yes, and don't ask again for this</button>`
    : ""
  return `<div class="card permission"><div class="card-title">Allow RockyCode to ${escape(verb)}?</div>
    <div class="card-text"><code>${escape(what)}</code></div>
    ${item.files.map((file, index) => patchView(file, `perm:${item.id}:${index}`, true)).join("")}
    <div class="choices">
      <button class="choice primary" data-action="permission" data-id="${item.id}" data-decision="once"><kbd>1</kbd> Yes</button>
      ${always}
      <button class="choice" data-action="permission" data-id="${item.id}" data-decision="reject"><kbd>${item.canSave ? 3 : 2}</kbd> No, tell RockyCode what to do differently</button>
    </div></div>`
}

// Number keys answer the first waiting permission, as in a terminal prompt, unless the user is typing.
document.addEventListener("keydown", (event) => {
  if (document.activeElement === input && input.value) return
  if (document.activeElement instanceof HTMLInputElement) return
  const first = state?.permissions[0]
  if (!first || !/^[123]$/.test(event.key)) return
  const decisions = first.canSave ? (["once", "always", "reject"] as const) : (["once", "reject"] as const)
  const decision = decisions[Number(event.key) - 1]
  if (!decision) return
  event.preventDefault()
  send({ type: "permission", id: first.id, decision })
  if (decision === "reject") input.focus()
})

function form(item: Form) {
  return `<form class="card form" data-form="${item.id}"><div class="card-title">${escape(item.title)}</div>
    ${item.fields.map(field).join("")}
    <div class="buttons"><button type="button" class="primary" data-action="form" data-id="${item.id}">Answer</button><button type="button" data-action="cancel-form" data-id="${item.id}">Skip</button></div></form>`
}

function field(item: FormField) {
  const label = `<div class="field-title">${escape(item.title)}${item.required ? " *" : ""}</div>${
    item.description ? `<div class="muted">${escape(item.description)}</div>` : ""
  }`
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

function copyText(id: string) {
  const item = state?.messages.find((entry) => entry.id === id)
  return item?.type === "user" ? item.text : ""
}

function filePatches(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item): item is FilePatch =>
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

function short(file: string) {
  const root = state?.directory.replaceAll("\\", "/").replace(/\/?$/, "/") ?? ""
  const normalized = file.replaceAll("\\", "/")
  return root && normalized.startsWith(root) ? normalized.slice(root.length) : file
}

function compact(value: number) {
  return value >= 1000 ? `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k` : String(value)
}

function ago(time: number) {
  const minutes = Math.round((Date.now() - time) / 60000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`
  return new Date(time).toLocaleDateString()
}

function clip(text: string) {
  return text.length > 8000 ? `${text.slice(0, 8000)}\n… (${text.length - 8000} more characters)` : text
}

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
}
