import type {
  FormInfo,
  OpenCodeClient,
  OpenCodeEvent,
  PermissionRequest,
  SessionInfo,
  SessionMessageInfo,
} from "../../../../packages/client/src/promise/index"
import type {
  Attachment,
  Block,
  Command,
  EditorContext,
  FilePatch,
  Change,
  Form,
  FormField,
  Message,
  Mode,
  Permission,
  Request,
  State,
  ToolState,
  Update,
} from "../protocol"

/** What the controller needs from VS Code; the extension supplies it, tests supply a stand-in. */
export type Host = {
  /** Sends the latest state to the webview. */
  readonly render: (state: State) => void
  /** Sends a one-off update to the webview: search results, or text for the input box. */
  readonly post: (update: Update) => void
  readonly openFile: (path: string, line?: number) => void
  /** Opens VS Code's diff editor: `proposed` previews a change that is not applied yet. */
  readonly openDiff: (file: string, patch: string, proposed: boolean) => void
  readonly pickFiles: () => Promise<readonly Attachment[]>
  readonly createAgent: () => void
  readonly setup: () => void
  readonly reconnect: () => void
  readonly defaultMode: () => Mode
  /** Saves a pasted file and returns its path. */
  readonly savePaste: (name: string, mime: string, data: string) => Promise<string>
  readonly openInTab: () => void
  readonly error: (message: string) => void
}

const editTools = ["edit", "write", "patch", "apply_patch", "multiedit"]

/** The session rules each mode sets. Plan mode keeps asking; the plan agent itself doesn't edit. */
function modeRules(mode: Mode) {
  const effect = mode === "auto" ? ("allow" as const) : ("ask" as const)
  return editTools.map((tool) => ({ action: tool, resource: "*", effect }))
}

/** Actions `/` offers before the project's own commands and skills. */
const builtins: Command[] = [
  { name: "new", description: "Start a new chat", kind: "builtin" },
  { name: "compact", description: "Summarize the chat so far to free up context", kind: "builtin" },
  { name: "history", description: "Open an earlier chat", kind: "builtin" },
  { name: "agents", description: "Create an agent for a task", kind: "builtin" },
  { name: "plan", description: "Switch to plan mode: explore and plan without editing", kind: "builtin" },
  { name: "setup", description: "Add or change model endpoints and keys", kind: "builtin" },
  { name: "tab", description: "Open a new chat in an editor tab", kind: "builtin" },
]

/**
 * The chat panel's state and everything that changes it: loading sessions, sending prompts, following the server's
 * live events and answering permission and question prompts. It has no VS Code dependency, so tests drive it with a
 * real server.
 */
export class Controller {
  private state: State
  private readonly abort = new AbortController()
  private refreshTimer: ReturnType<typeof setTimeout> | undefined
  private renderTimer: ReturnType<typeof setTimeout> | undefined
  /** Sessions whose permission prompts belong here: the open one and the subagent sessions it started. */
  private readonly family = new Set<string>()
  private attachmentCounter = 0
  /** Context window by model key, for the usage meter. */
  private readonly limits = new Map<string, number>()
  /** The agent to go back to when leaving plan mode. */
  private agentBeforePlan = "build"

  constructor(
    private readonly client: OpenCodeClient,
    directory: string,
    private readonly host: Host,
  ) {
    this.state = {
      connection: { status: "ready" },
      directory,
      sessions: [],
      messages: [],
      running: false,
      models: [],
      agents: [],
      agent: "build",
      permissions: [],
      forms: [],
      attachments: [],
      changes: [],
      view: "chat",
      mode: host.defaultMode(),
      commands: builtins,
      includeEditor: true,
    }
    if (this.state.mode === "plan") this.state = { ...this.state, agent: "plan" }
  }

  get snapshot() {
    return this.state
  }

  async start() {
    void this.follow()
    await Promise.all([this.loadModels(), this.loadAgents(), this.loadSessions(), this.loadCommands()])
    this.render(true)
  }

  dispose() {
    this.abort.abort()
    clearTimeout(this.refreshTimer)
    clearTimeout(this.renderTimer)
  }

  /** The editor the user is in, offered as context for the next prompt. */
  setEditor(editor: EditorContext | undefined) {
    if (JSON.stringify(editor) === JSON.stringify(this.state.editor)) return
    this.update({ editor })
  }

  /** Adds editor context to the next prompt. */
  attach(attachment: Omit<Attachment, "id">) {
    this.attachmentCounter += 1
    this.update({ attachments: [...this.state.attachments, { ...attachment, id: `a${this.attachmentCounter}` }] })
  }

  async handle(request: Request): Promise<void> {
    switch (request.type) {
      case "ready":
        return this.render(true)
      case "send":
        return this.send(request.text, request.mentions)
      case "command":
        return this.runCommand(request.name, request.text)
      case "mode":
        return this.setMode(request.mode)
      case "searchFiles":
        return this.searchFiles(request.query, request.token)
      case "toggleEditor":
        return this.update({ includeEditor: !this.state.includeEditor })
      case "rewind":
        return this.rewind(request.messageID)
      case "undoRewind":
        return this.undoRewind()
      case "fork":
        return this.fork(request.messageID)
      case "compact":
        return this.compact()
      case "paste": {
        const file = await this.host.savePaste(request.name, request.mime, request.data)
        return this.attach({ label: request.name, path: file })
      }
      case "dropUris":
        for (const uri of request.uris.filter((item) => item.startsWith("file:"))) {
          const file = decodeURIComponent(new URL(uri).pathname).replace(/^\/([A-Za-z]:)/, "$1")
          this.attach({ label: relative(file, this.state.directory), path: file })
        }
        return
      case "openInTab":
        return this.host.openInTab()
      case "stop":
        return this.stop()
      case "newChat":
        return this.newChat()
      case "openSession":
        return this.openSession(request.id)
      case "deleteSession":
        return this.deleteSession(request.id)
      case "view":
        if (request.view === "history") void this.loadSessions()
        return this.update({ view: request.view })
      case "permission":
        return this.answerPermission(request.id, request.decision)
      case "form":
        return this.answerForm(request.id, request.answer)
      case "cancelForm":
        return this.cancelForm(request.id)
      case "model":
        return this.chooseModel(request.id)
      case "agent":
        return this.chooseAgent(request.id)
      case "attachFile":
        for (const attachment of await this.host.pickFiles()) this.attach(attachment)
        return
      case "removeAttachment":
        return this.update({ attachments: this.state.attachments.filter((item) => item.id !== request.id) })
      case "openFile":
        return this.host.openFile(request.path, request.line)
      case "openDiff":
        return this.openDiff(request.file)
      case "openPatch":
        return this.host.openDiff(request.file, request.patch, request.proposed)
      case "createAgent":
        return this.host.createAgent()
      case "setup":
        return this.host.setup()
      case "reconnect":
        return this.host.reconnect()
    }
  }

  newChat() {
    this.family.clear()
    this.update({
      sessionID: undefined,
      title: undefined,
      messages: [],
      running: false,
      permissions: [],
      forms: [],
      changes: [],
      view: "chat",
      context: undefined,
      rewound: undefined,
    })
  }

  async openSession(id: string) {
    this.family.clear()
    this.family.add(id)
    const session = await this.client.session.get({ sessionID: id })
    this.update({
      sessionID: id,
      title: session.title,
      view: "chat",
      running: false,
      permissions: [],
      forms: [],
      ...(session.agent ? { agent: session.agent } : {}),
      ...(session.model ? { model: modelKey(session.model) } : {}),
      rewound: session.revert?.messageID,
      context: undefined,
    })
    await Promise.all([this.loadMessages(), this.loadPending(), this.loadChanges(), this.loadChildren(id)])
  }

  private async send(text: string, mentions: readonly string[] = [], skills: readonly string[] = []) {
    const trimmed = text.trim()
    if (!trimmed && this.state.attachments.length === 0) return
    const editor = this.state.includeEditor ? this.state.editor : undefined
    const attachments =
      editor && !this.state.attachments.some((item) => item.path === editor.path && !item.range && !editor.range)
        ? [...this.state.attachments, { ...editor, id: "editor" }]
        : this.state.attachments
    const sessionID = this.state.sessionID ?? (await this.createSession(trimmed))
    // Shown right away; the next load replaces it with the stored message.
    const echo: Message = {
      type: "user",
      id: `local:${Date.now()}`,
      text: trimmed,
      files: attachments.map((item) => ({ name: item.label, uri: "" })),
    }
    this.update({ attachments: [], running: true, messages: [...this.state.messages, echo] })
    const body = promptText(trimmed, attachments, this.state.directory)
    // The mention ranges point into the text the server gets, after any code written in front of it.
    const offset = body.length - trimmed.length
    await this.client.session.prompt({
      sessionID,
      text: body,
      files: [
        ...attachments
          .filter((item) => item.text === undefined)
          .map((item) => ({ uri: fileURI(item.path), name: item.label })),
        ...mentionFiles(trimmed, mentions, this.state.directory, offset),
      ],
      ...(skills.length ? { skills: skills.map((id) => ({ id })) } : {}),
      // The chat shows what the user typed and which code went with it, not the code written into the prompt.
      metadata: {
        rockycoder: {
          text: trimmed,
          context: attachments.filter((item) => item.text !== undefined).map((item) => item.label),
        },
      },
    })
  }

  private async runCommand(name: string, text: string): Promise<void> {
    const command = this.state.commands.find((item) => item.name === name)
    if (!command) return this.send(`/${name} ${text}`)
    if (command.kind === "skill") return this.send(text ? `/${name} ${text}` : `/${name}`, [], [command.id ?? name])
    if (command.kind === "command") {
      const sessionID = this.state.sessionID ?? (await this.createSession(`/${name} ${text}`))
      this.update({ running: true })
      return this.client.session.command({ sessionID, name, text })
    }
    if (name === "new") return this.newChat()
    if (name === "compact") return this.compact()
    if (name === "history") return this.handle({ type: "view", view: "history" })
    if (name === "agents") return this.host.createAgent()
    if (name === "plan") return this.setMode("plan")
    if (name === "setup") return this.host.setup()
    if (name === "tab") return this.host.openInTab()
  }

  private async setMode(mode: Mode) {
    const previous = this.state.mode
    if (previous === mode) return
    this.update({ mode })
    if (mode === "plan" && this.state.agents.some((agent) => agent.id === "plan")) {
      if (this.state.agent !== "plan") this.agentBeforePlan = this.state.agent
      await this.chooseAgent("plan")
    }
    if (previous === "plan" && this.state.agent === "plan") await this.chooseAgent(this.agentBeforePlan)
    if (this.state.sessionID)
      await this.client.session.update({ sessionID: this.state.sessionID, permissions: modeRules(mode) })
  }

  private async searchFiles(query: string, token: number) {
    const response = await this.client.file.find({ location: { directory: this.state.directory }, query, limit: 30 })
    this.host.post({
      type: "files",
      token,
      results: response.data.map((entry) => ({ path: entry.path, directory: entry.type === "directory" })),
    })
  }

  /** Takes the chat back to before a prompt, undoing its file changes; the prompt goes back in the input box. */
  private async rewind(messageID: string) {
    const sessionID = this.state.sessionID
    if (!sessionID) return
    if (this.state.running) await this.client.session.interrupt({ sessionID })
    const message = this.state.messages.find((item) => item.id === messageID)
    await this.client.session.revert.stage({ sessionID, messageID, files: true })
    this.update({ rewound: messageID })
    if (message?.type === "user") this.host.post({ type: "draft", text: message.text })
    await Promise.all([this.loadMessages(), this.loadChanges()])
  }

  private async undoRewind() {
    if (!this.state.sessionID) return
    await this.client.session.revert.clear({ sessionID: this.state.sessionID })
    this.update({ rewound: undefined })
    await Promise.all([this.loadMessages(), this.loadChanges()])
  }

  /** A new chat with the messages before this prompt; the prompt goes in the input box to edit. */
  private async fork(messageID: string) {
    if (!this.state.sessionID) return
    const message = this.state.messages.find((item) => item.id === messageID)
    const forked = await this.client.session.fork({ sessionID: this.state.sessionID, before: messageID })
    await this.openSession(forked.id)
    void this.loadSessions()
    if (message?.type === "user") this.host.post({ type: "draft", text: message.text })
  }

  private async compact() {
    if (!this.state.sessionID) return
    this.update({ running: true })
    await this.client.session.compact({ sessionID: this.state.sessionID })
  }

  private async createSession(text: string) {
    const model = this.state.model ? parseModel(this.state.model) : undefined
    const session = await this.client.session.create({
      title: text.split("\n")[0]?.slice(0, 80) || undefined,
      agent: this.state.agent,
      ...(model ? { model } : {}),
      location: { directory: this.state.directory },
      permissions: modeRules(this.state.mode),
    })
    this.family.clear()
    this.family.add(session.id)
    this.update({ sessionID: session.id, title: session.title })
    void this.loadSessions()
    return session.id
  }

  private async stop() {
    if (!this.state.sessionID) return
    await this.client.session.interrupt({ sessionID: this.state.sessionID })
  }

  private async deleteSession(id: string) {
    await this.client.session.remove({ sessionID: id })
    if (this.state.sessionID === id) this.newChat()
    await this.loadSessions()
  }

  private async chooseModel(id: string) {
    this.update({ model: id || undefined })
    const model = id ? parseModel(id) : undefined
    if (this.state.sessionID && model) await this.client.session.switchModel({ sessionID: this.state.sessionID, model })
  }

  private async chooseAgent(id: string) {
    this.update({ agent: id })
    if (this.state.sessionID) await this.client.session.switchAgent({ sessionID: this.state.sessionID, agent: id })
  }

  private async answerPermission(id: string, decision: "once" | "always" | "reject") {
    const request = this.state.permissions.find((item) => item.id === id)
    if (!request) return
    this.update({ permissions: this.state.permissions.filter((item) => item.id !== id) })
    await this.client.permission.reply({ sessionID: request.sessionID, requestID: id, decision })
  }

  private async answerForm(id: string, answer: Record<string, string | number | boolean | string[]>) {
    const form = this.state.forms.find((item) => item.id === id)
    if (!form) return
    this.update({ forms: this.state.forms.filter((item) => item.id !== id) })
    await this.client.session.form.reply({ sessionID: form.sessionID, formID: id, answer })
  }

  private async cancelForm(id: string) {
    const form = this.state.forms.find((item) => item.id === id)
    if (!form) return
    this.update({ forms: this.state.forms.filter((item) => item.id !== id) })
    await this.client.session.form.cancel({ sessionID: form.sessionID, formID: id })
  }

  private async openDiff(file: string) {
    if (!this.state.sessionID) return
    const diffs = await this.client.session.diff({ sessionID: this.state.sessionID })
    const diff = diffs.find((item) => item.file === file)
    if (diff) this.host.openDiff(file, diff.patch, false)
  }

  private async loadModels() {
    const location = { directory: this.state.directory }
    const [models, fallback] = await Promise.all([
      this.client.model.list({ location, types: ["chat"] }),
      this.client.model.default({ location }),
    ])
    this.update({
      ...(this.state.model === undefined && fallback.data ? { model: modelKey(fallback.data) } : {}),
      models: models.data.map((model) => {
        this.limits.set(modelKey({ id: model.id, providerID: model.providerID }), model.limit.context)
        return {
          id: modelKey({ id: model.id, providerID: model.providerID }),
          label: model.name,
          detail: model.providerID.replace(/^company-/, ""),
        }
      }),
    })
  }

  private async loadAgents() {
    const agents = await this.client.agent.list({ location: { directory: this.state.directory } })
    const primary = agents.data.filter((agent) => agent.mode !== "subagent" && !agent.hidden)
    this.update({
      agents: primary.map((agent) => ({ id: agent.id, label: agent.name, detail: agent.description })),
      agent: primary.some((agent) => agent.id === this.state.agent) ? this.state.agent : (primary[0]?.id ?? "build"),
    })
  }

  private async loadCommands() {
    const location = { directory: this.state.directory }
    const [commands, skills] = await Promise.all([
      this.client.command.list({ location }).catch(() => ({ data: [] })),
      this.client.skill.list({ location }).catch(() => ({ data: [] })),
    ])
    this.update({
      commands: [
        ...builtins,
        ...commands.data.map((item): Command => ({ name: item.name, description: item.description, kind: "command" })),
        ...skills.data.map(
          (item): Command => ({ name: item.name, description: item.description, kind: "skill", id: item.id }),
        ),
      ],
    })
  }

  private async loadSessions() {
    const response = await this.client.session.list({
      directory: this.state.directory,
      parentID: null,
      order: "desc",
      limit: 50,
    })
    this.update({ sessions: response.data.map(summary) })
  }

  private async loadChildren(id: string) {
    const response = await this.client.session.list({ parentID: id, limit: 100 })
    for (const child of response.data) this.family.add(child.id)
  }

  private async loadMessages() {
    const sessionID = this.state.sessionID
    if (!sessionID) return
    const messages: SessionMessageInfo[] = []
    let cursor: string | undefined
    // The server returns at most 200 messages a page.
    do {
      const page = await this.client.message.list(
        cursor ? { sessionID, limit: 200, cursor } : { sessionID, order: "asc", limit: 200 },
      )
      messages.push(...page.data)
      cursor = page.cursor.next ?? undefined
    } while (cursor && sessionID === this.state.sessionID)
    if (sessionID !== this.state.sessionID) return
    const boundary = this.state.rewound ? messages.findIndex((item) => item.id === this.state.rewound) : -1
    const visible = boundary === -1 ? messages : messages.slice(0, boundary)
    const last = visible.findLast((item) => item.type === "assistant" && item.tokens !== undefined)
    const tokens = last?.type === "assistant" ? last.tokens : undefined
    this.update({
      messages: visible.flatMap(toMessage),
      context: tokens
        ? {
            used: tokens.input + tokens.output + tokens.cache.read + tokens.cache.write,
            limit: this.state.model ? this.limits.get(this.state.model) : undefined,
          }
        : this.state.context,
    })
  }

  private async loadPending() {
    const location = { directory: this.state.directory }
    const [permissions, forms] = await Promise.all([
      this.client.permission.request.list({ location }),
      this.client.form.list({ location }),
    ])
    this.update({
      permissions: permissions.data.filter((item) => this.family.has(item.sessionID)).map(toPermission),
      forms: forms.data.filter((item) => this.family.has(item.sessionID)).map(toForm),
    })
  }

  private async loadChanges() {
    const sessionID = this.state.sessionID
    if (!sessionID) return this.update({ changes: [] })
    const diffs = await this.client.session.diff({ sessionID })
    this.update({
      changes: diffs.map(
        (item): Change => ({
          file: item.file,
          additions: item.additions,
          deletions: item.deletions,
          status: item.status,
        }),
      ),
    })
  }

  /** Follows the server's events for as long as the panel lives, reconnecting after a dropped stream. */
  private async follow() {
    while (!this.abort.signal.aborted) {
      try {
        for await (const event of this.client.event.subscribe({ signal: this.abort.signal })) this.onEvent(event)
      } catch (cause) {
        if (this.abort.signal.aborted) return
        this.update({ connection: { status: "error", message: errorText(cause) } })
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      if (this.state.connection.status === "error") this.update({ connection: { status: "ready" } })
    }
  }

  private onEvent(event: OpenCodeEvent) {
    // Sent on every (re)connect: anything may have happened while the stream was down.
    if (event.type === "server.connected") {
      if (this.state.sessionID) void Promise.all([this.loadMessages(), this.loadPending(), this.loadChanges()])
      return
    }
    const data: { readonly sessionID?: string; readonly parentID?: string } =
      "data" in event && typeof event.data === "object" && event.data !== null ? event.data : {}
    // Plugins load in the background, so lists fill in after startup and change when config does.
    if (event.type === "model.updated") return void this.loadModels().catch(() => undefined)
    if (event.type === "agent.updated") return void this.loadAgents().catch(() => undefined)
    if (event.type === "command.updated" || event.type === "skill.updated")
      return void this.loadCommands().catch(() => undefined)
    if (event.type === "session.created") {
      const info = (event.data as { readonly info?: SessionInfo }).info
      if (info?.parentID && this.family.has(info.parentID)) this.family.add(info.id)
      if (!info?.parentID) void this.loadSessions()
      return
    }
    if (event.type === "permission.asked") {
      if (!this.family.has(event.data.sessionID)) return
      return this.update({ permissions: [...this.state.permissions, toPermission(event.data)] })
    }
    if (event.type === "permission.replied" || event.type === "form.replied" || event.type === "form.cancelled")
      return void this.loadPending()
    if (event.type === "form.created") return void this.loadPending()
    if (event.type === "session.renamed" && data.sessionID === this.state.sessionID) {
      void this.loadSessions()
      return this.update({ title: (event.data as { readonly title?: string }).title })
    }
    if (!data.sessionID || data.sessionID !== this.state.sessionID) return
    if (event.type === "session.revert.staged") {
      this.update({ rewound: event.data.revert.messageID })
      return void this.loadMessages()
    }
    if (event.type === "session.revert.cleared" || event.type === "session.revert.committed") {
      this.update({ rewound: undefined })
      return void this.loadMessages()
    }

    if (event.type === "session.execution.started") return this.update({ running: true })
    if (
      event.type === "session.execution.succeeded" ||
      event.type === "session.execution.failed" ||
      event.type === "session.execution.interrupted" ||
      event.type === "session.idle"
    ) {
      this.update({ running: false })
      void this.loadChanges()
      void this.loadSessions()
      return this.refresh()
    }
    if (event.type === "session.text.delta" || event.type === "session.reasoning.delta")
      return this.applyDelta(
        event.data.assistantMessageID,
        event.data.ordinal,
        event.data.delta,
        event.type === "session.text.delta" ? "text" : "reasoning",
      )
    if (event.type === "session.tool.input.delta") return
    if (event.type === "session.tool.success") void this.loadChanges()
    this.refresh()
  }

  /** Streams text into the message as it arrives; the next refresh replaces it with the stored version. */
  private applyDelta(messageID: string, ordinal: number, delta: string, kind: "text" | "reasoning") {
    const index = this.state.messages.findIndex((message) => message.id === messageID)
    const current =
      index === -1
        ? ({ type: "assistant", id: messageID, agent: this.state.agent, model: "", blocks: [], done: false } as const)
        : this.state.messages[index]
    if (current?.type !== "assistant") return
    const blocks = [...current.blocks]
    const block = blocks[ordinal]
    if (block && (block.type === "text" || block.type === "reasoning"))
      blocks[ordinal] = { ...block, text: block.text + delta }
    else
      blocks[ordinal] =
        kind === "text" ? { type: "text", text: delta } : { type: "reasoning", text: delta, done: false }
    const next = { ...current, blocks: Array.from(blocks, (item) => item ?? { type: "text" as const, text: "" }) }
    const messages = [...this.state.messages]
    if (index === -1) messages.push(next)
    else messages[index] = next
    this.update({ messages, running: true })
  }

  /** Reloads the open session's messages soon, coalescing the bursts of events one step produces. */
  private refresh() {
    clearTimeout(this.refreshTimer)
    this.refreshTimer = setTimeout(
      () => void this.loadMessages().catch((cause) => this.host.error(errorText(cause))),
      120,
    )
  }

  private update(change: Partial<State>) {
    this.state = { ...this.state, ...change }
    this.render()
  }

  private render(now = false) {
    clearTimeout(this.renderTimer)
    if (now) return this.host.render(this.state)
    this.renderTimer = setTimeout(() => this.host.render(this.state), 30)
  }
}

function toMessage(message: SessionMessageInfo): Message[] {
  if (message.type === "user") {
    const sent = typedPrompt(message.metadata?.rockycoder)
    return [
      {
        type: "user",
        id: message.id,
        text: sent?.text ?? message.text,
        files: [
          ...(sent?.context ?? []).map((label) => ({ name: label, uri: "" })),
          ...(message.files ?? []).map((file) => ({ name: file.name ?? "file", uri: fileSource(file.source) })),
        ],
      },
    ]
  }
  if (message.type === "assistant")
    return [
      {
        type: "assistant",
        id: message.id,
        agent: message.agent,
        model: message.model.id,
        blocks: message.content.map(toBlock),
        error: message.error?.message,
        done: message.time.completed !== undefined || message.finish !== undefined || message.error !== undefined,
      },
    ]
  if (message.type === "compaction")
    return [{ type: "notice", id: message.id, text: "Earlier messages were summarized to save context." }]
  if (message.type === "agent-switched")
    return [{ type: "notice", id: message.id, text: `Switched to the ${message.agent} agent` }]
  if (message.type === "model-switched")
    return [{ type: "notice", id: message.id, text: `Switched to ${message.model.id}` }]
  return []
}

function typedPrompt(value: unknown) {
  if (typeof value !== "object" || value === null || !("text" in value) || typeof value.text !== "string") return
  const context =
    "context" in value && Array.isArray(value.context) ? value.context.filter((item) => typeof item === "string") : []
  return { text: value.text, context: context as string[] }
}

function toBlock(block: Extract<SessionMessageInfo, { type: "assistant" }>["content"][number]): Block {
  if (block.type === "text") return { type: "text", text: block.text }
  if (block.type === "reasoning")
    return { type: "reasoning", text: block.text, done: block.time?.completed !== undefined }
  return { type: "tool", id: block.id, name: block.name, state: toolState(block.state) }
}

function toolState(
  state: Extract<Extract<SessionMessageInfo, { type: "assistant" }>["content"][number], { type: "tool" }>["state"],
): ToolState {
  if (state.status === "streaming") return { status: "streaming", input: state.input }
  if (state.status === "running") return { status: "running", input: state.input }
  if (state.status === "completed")
    return {
      status: "completed",
      input: state.input,
      output: state.content
        .flatMap((item) => (item.type === "text" ? [item.text] : [`[${item.name ?? item.mime}]`]))
        .join("\n"),
      metadata: state.metadata,
    }
  return { status: "error", input: state.input, error: state.error.message }
}

function toPermission(request: PermissionRequest): Permission {
  return {
    id: request.id,
    sessionID: request.sessionID,
    action: request.action,
    resources: request.resources,
    message: request.message,
    canSave: (request.save?.length ?? 0) > 0,
    files: patches(request.metadata?.files),
  }
}

/** The `files` a tool or permission reports in its metadata: `{ file, patch, additions, deletions }` each. */
export function patches(value: unknown): FilePatch[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return []
    const entry = item as Record<string, unknown>
    if (typeof entry.file !== "string" || typeof entry.patch !== "string") return []
    return [
      {
        file: entry.file,
        patch: entry.patch,
        additions: typeof entry.additions === "number" ? entry.additions : 0,
        deletions: typeof entry.deletions === "number" ? entry.deletions : 0,
      },
    ]
  })
}

function toForm(form: FormInfo): Form {
  return {
    id: form.id,
    sessionID: form.sessionID,
    title: form.title,
    fields: form.fields.flatMap((field): FormField[] => {
      if (field.type === "external" || ("hidden" in field && field.hidden)) return []
      const base = {
        key: field.key,
        title: field.title ?? field.key,
        description: field.description,
        required: field.required ?? false,
      }
      if (field.type === "boolean") return [{ ...base, kind: "boolean", options: [], default: field.default }]
      if (field.type === "number" || field.type === "integer")
        return [
          {
            ...base,
            kind: "number",
            options: [],
            default: typeof field.default === "number" ? field.default : undefined,
          },
        ]
      if (field.type === "multiselect")
        return [{ ...base, kind: "multi", options: field.options.map(option), default: field.default }]
      if (field.options?.length)
        return [{ ...base, kind: "choice", options: field.options.map(option), default: field.default }]
      return [{ ...base, kind: "text", options: [], default: field.default }]
    }),
  }
}

function option(item: { readonly value: string; readonly title?: string }) {
  return { value: item.value, label: item.title ?? item.value }
}

function summary(session: SessionInfo) {
  return { id: session.id, title: session.title || "Untitled chat", updated: session.time.updated }
}

/** The prompt text with selected lines written in, since the server reads whole files only. */
function promptText(text: string, attachments: readonly Attachment[], directory: string) {
  const snippets = attachments.filter((item) => item.text !== undefined)
  if (snippets.length === 0) return text
  const context = snippets
    .map((item) => {
      const where = item.range
        ? `${relative(item.path, directory)} (lines ${item.range.start}-${item.range.end})`
        : relative(item.path, directory)
      return `${where}:\n\`\`\`${item.language ?? ""}\n${item.text}\n\`\`\``
    })
    .join("\n\n")
  return `${context}\n\n${text}`
}

/** Files picked with `@`, each pointing at its `@path` in the prompt. */
function mentionFiles(text: string, mentions: readonly string[], directory: string, offset: number) {
  return [...new Set(mentions)].flatMap((mention) => {
    const token = `@${mention}`
    const start = text.indexOf(token)
    if (start === -1) return []
    const file = /^([A-Za-z]:)?[\\/]/.test(mention) ? mention : `${directory.replace(/[\\/]$/, "")}/${mention}`
    return [
      {
        uri: fileURI(file),
        name: mention,
        mention: { start: start + offset, end: start + offset + token.length, text: token },
      },
    ]
  })
}

function relative(file: string, directory: string) {
  const normalized = file.replaceAll("\\", "/")
  const root = directory.replaceAll("\\", "/").replace(/\/?$/, "/")
  return normalized.startsWith(root) ? normalized.slice(root.length) : normalized
}

function fileURI(file: string) {
  const normalized = file.replaceAll("\\", "/")
  return encodeURI(`file://${normalized.startsWith("/") ? "" : "/"}${normalized}`)
}

function fileSource(source: unknown) {
  return typeof source === "object" && source !== null && "uri" in source && typeof source.uri === "string"
    ? source.uri
    : ""
}

export function modelKey(model: { readonly id: string; readonly providerID: string }) {
  return `${model.providerID}/${model.id}`
}

export function parseModel(key: string) {
  const slash = key.indexOf("/")
  return { providerID: key.slice(0, slash), id: key.slice(slash + 1) }
}

export function errorText(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}
