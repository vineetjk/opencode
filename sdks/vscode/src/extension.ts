import "./polyfill"
import { randomBytes } from "node:crypto"
import path from "node:path"
import * as vscode from "vscode"
import { draft, render, slug } from "./core/agents"
import { connect, resolveExecutable, type Connection } from "./core/connection"
import { Controller, errorText, parseModel, type Host } from "./core/controller"
import { original, proposed } from "./core/patch"
import type { Attachment, EditorContext, Mode, Request, State, Update } from "./protocol"

const scheme = "rockycode-original"

/** The text shown on the left of a diff, by URI: the file before a change, or as it is now for a proposed one. */
const contents = new Map<string, string>()

export function activate(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel("RockyCode")
  const app = new App(context, output)
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100)
  status.text = "$(sparkle) RockyCode"
  status.tooltip = "Open RockyCode (Ctrl+Esc)"
  status.command = "rockycode.focus"
  status.show()
  context.subscriptions.push(
    output,
    status,
    app,
    vscode.window.registerWebviewViewProvider("rockycode.chat", app, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.workspace.registerTextDocumentContentProvider(scheme, {
      provideTextDocumentContent: (uri) => contents.get(uri.toString()) ?? "",
    }),
    vscode.window.registerWebviewPanelSerializer("rockycode.tab", {
      // A tab left open when VS Code closed comes back as a fresh chat.
      deserializeWebviewPanel: async (panel) => app.adoptTab(panel),
    }),
    vscode.commands.registerCommand("rockycode.focus", () => app.focus()),
    vscode.commands.registerCommand("rockycode.openInTab", () => app.openTab()),
    vscode.commands.registerCommand("rockycode.newChat", async () => (await app.active())?.controller?.newChat()),
    vscode.commands.registerCommand("rockycode.history", async () =>
      (await app.active())?.request({ type: "view", view: "history" }),
    ),
    vscode.commands.registerCommand("rockycode.addSelection", () => app.addSelection()),
    vscode.commands.registerCommand("rockycode.addFile", (uri?: vscode.Uri, selected?: vscode.Uri[]) =>
      app.addFiles(uri, selected),
    ),
    vscode.commands.registerCommand("rockycode.createAgent", () => app.createAgent()),
    vscode.commands.registerCommand("rockycode.showChanges", () => app.showChanges()),
    vscode.commands.registerCommand("rockycode.setup", () => app.terminal(["setup"], "RockyCode setup")),
    vscode.commands.registerCommand("rockycode.openTerminal", () => app.terminal([], "RockyCode")),
    vscode.commands.registerCommand("rockycode.reconnect", () => app.reconnect()),
    vscode.commands.registerCommand("rockycode.cycleMode", async () => {
      const chat = await app.active()
      const mode = chat?.controller?.snapshot.mode
      if (chat && mode)
        await chat.request({ type: "mode", mode: mode === "ask" ? "auto" : mode === "auto" ? "plan" : "ask" })
    }),
  )
}

export function deactivate() {}

/**
 * Owns the connection to the background service, shared by every chat, and the chats themselves: the one in the side
 * bar and any opened in editor tabs.
 */
class App implements vscode.WebviewViewProvider, vscode.Disposable {
  private connection: Connection | undefined
  private connecting: Promise<Connection | undefined> | undefined
  private status: State["connection"] = { status: "connecting" }
  private readonly chats = new Set<Chat>()
  private sidebar: Chat | undefined
  /** The chat the user last worked in: commands such as Add Selection go there. */
  private last: Chat | undefined
  private editor: EditorContext | undefined
  private readonly listeners: vscode.Disposable[] = []

  constructor(
    readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
  ) {
    const track = () => {
      this.editor = editorContext()
      for (const chat of this.chats) chat.controller?.setEditor(this.editor)
    }
    this.listeners.push(
      // Focusing a chat in an editor tab clears the active editor; keep the last one until it is closed.
      vscode.window.onDidChangeActiveTextEditor((editor) => editor && track()),
      vscode.window.onDidChangeTextEditorSelection(
        (event) => event.textEditor === vscode.window.activeTextEditor && track(),
      ),
      vscode.window.onDidChangeVisibleTextEditors((editors) => {
        if (!this.editor || editors.some((editor) => editor.document.uri.fsPath === this.editor?.path)) return
        this.editor = undefined
        for (const chat of this.chats) chat.controller?.setEditor(undefined)
      }),
    )
    this.editor = editorContext()
  }

  get currentEditor() {
    return this.editor
  }

  get connectionStatus() {
    return this.status
  }

  resolveWebviewView(view: vscode.WebviewView) {
    const chat = new Chat(this, view.webview, (listener) =>
      view.onDidChangeVisibility(() => view.visible && listener()),
    )
    this.sidebar = chat
    this.last ??= chat
    view.onDidDispose(() => {
      chat.dispose()
      if (this.sidebar === chat) this.sidebar = undefined
    })
  }

  openTab() {
    const panel = vscode.window.createWebviewPanel("rockycode.tab", "RockyCode", vscode.ViewColumn.Beside, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "dist")],
    })
    this.adoptTab(panel)
    panel.reveal()
  }

  adoptTab(panel: vscode.WebviewPanel) {
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, "images", "logo.svg")
    const chat = new Chat(
      this,
      panel.webview,
      (listener) => panel.onDidChangeViewState(() => panel.active && listener()),
      (title) => {
        panel.title = title ? `RockyCode: ${title.slice(0, 30)}` : "RockyCode"
      },
    )
    this.last = chat
    panel.onDidDispose(() => chat.dispose())
  }

  register(chat: Chat) {
    this.chats.add(chat)
  }

  unregister(chat: Chat) {
    this.chats.delete(chat)
    if (this.last === chat) this.last = this.sidebar
  }

  touch(chat: Chat) {
    this.last = chat
  }

  async focus() {
    if (this.last && this.last !== this.sidebar && this.chats.has(this.last)) return this.last.post({ type: "focus" })
    await vscode.commands.executeCommand("rockycode.chat.focus")
    this.sidebar?.post({ type: "focus" })
  }

  /** The chat commands go to, opening the side bar when there is none yet. */
  async active() {
    if (this.last && this.chats.has(this.last)) return this.last
    await vscode.commands.executeCommand("rockycode.chat.focus")
    for (let attempt = 0; attempt < 20 && !this.sidebar; attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50))
    return this.sidebar
  }

  /** The shared connection, connecting first when needed. Undefined when the service can't be reached. */
  connect() {
    if (this.connection) return Promise.resolve(this.connection)
    this.connecting ??= this.start().finally(() => {
      this.connecting = undefined
    })
    return this.connecting
  }

  async reconnect() {
    this.connection = undefined
    for (const chat of this.chats) chat.disconnect()
    for (const chat of this.chats) void chat.ready()
  }

  dispose() {
    for (const chat of this.chats) chat.dispose()
    for (const listener of this.listeners) listener.dispose()
  }

  async addSelection() {
    const editor = vscode.window.activeTextEditor
    if (!editor) return
    const controller = await (await this.active())?.ready()
    if (!controller) return
    const file = editor.document.uri.fsPath
    if (editor.selection.isEmpty) controller.attach({ label: relative(file), path: file })
    else controller.attach(selectionContext(editor))
    await this.focus()
  }

  async addFiles(uri?: vscode.Uri, selected?: vscode.Uri[]) {
    const active = vscode.window.activeTextEditor?.document.uri
    const uris = selected?.length ? selected : uri ? [uri] : active ? [active] : []
    if (uris.length === 0) return
    const controller = await (await this.active())?.ready()
    if (!controller) return
    for (const item of uris) controller.attach({ label: relative(item.fsPath), path: item.fsPath })
    await this.focus()
  }

  async createAgent() {
    const folder = vscode.workspace.workspaceFolders?.[0]
    if (!folder)
      return void vscode.window.showWarningMessage(
        "Open a folder first: agents are saved in the project's .rockycode/agents folder.",
      )
    const task = await vscode.window.showInputBox({
      title: "Create an agent",
      prompt: "Describe the task this agent is for. RockyCode writes its instructions and access rules.",
      placeHolder: "e.g. Review STM32 HAL code for blocking calls in interrupts and missing volatile qualifiers",
      ignoreFocusOut: true,
    })
    if (!task?.trim()) return
    const connection = await this.connect()
    if (!connection) return
    const selected = this.last?.controller?.snapshot.model
    try {
      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "RockyCode is writing the agent…",
          cancellable: false,
        },
        () => draft(connection.client, task, selected ? parseModel(selected) : undefined),
      )
      const directory = vscode.Uri.joinPath(folder.uri, await projectFolder(folder.uri), "agents")
      await vscode.workspace.fs.createDirectory(directory)
      const file = await unusedFile(directory, result.name)
      await vscode.workspace.fs.writeFile(file, Buffer.from(render(result), "utf8"))
      await connection.client.location.reload().catch(() => undefined)
      await vscode.window.showTextDocument(file, { preview: false })
      vscode.window.showInformationMessage(
        `Agent "${path.basename(file.fsPath, ".md")}" saved (${result.access} access). Pick it in the chat's agent list, or ask the main agent to use it. Edit the file to adjust it.`,
      )
    } catch (cause) {
      this.error(`Couldn't create the agent: ${errorText(cause)}`)
    }
  }

  async showChanges() {
    const chat = await this.active()
    const changes = chat?.controller?.snapshot.changes ?? []
    if (changes.length === 0)
      return void vscode.window.showInformationMessage("This chat hasn't changed any files yet.")
    const picked = await vscode.window.showQuickPick(
      changes.map((change) => ({
        label: change.file,
        description: `+${change.additions} −${change.deletions}`,
        detail: change.status,
      })),
      { title: "Files changed in this chat", placeHolder: "Pick a file to see its diff" },
    )
    if (picked) await chat?.request({ type: "openDiff", file: picked.label })
  }

  terminal(args: string[], name: string) {
    const executable = this.connection?.executable ?? resolveExecutable(setting("executable", ""))
    const terminal = vscode.window.createTerminal({
      name,
      shellPath: executable,
      shellArgs: args,
      cwd: vscode.workspace.workspaceFolders?.[0]?.uri,
      env: { OPENCODE_CALLER: "vscode" },
    })
    terminal.show()
    // After setup, endpoints and keys have changed: pick them up.
    if (args[0] !== "setup") return
    const listener = vscode.window.onDidCloseTerminal((closed) => {
      if (closed !== terminal) return
      listener.dispose()
      void this.reconnect()
    })
  }

  async savePaste(name: string, data: string) {
    const directory = vscode.Uri.joinPath(this.context.globalStorageUri, "pastes")
    await vscode.workspace.fs.createDirectory(directory)
    const file = vscode.Uri.joinPath(directory, `${randomBytes(4).toString("hex")}-${name.replace(/[^\w.-]+/g, "_")}`)
    await vscode.workspace.fs.writeFile(file, Buffer.from(data, "base64"))
    return file.fsPath
  }

  error(message: string) {
    this.output.appendLine(message)
    void vscode.window.showErrorMessage(`RockyCode: ${message}`)
  }

  private async start() {
    this.status = { status: "connecting" }
    try {
      const connection = await connect(setting("executable", ""))
      this.output.appendLine(`Connected to ${connection.url} using ${connection.executable}`)
      this.connection = connection
      this.status = { status: "ready" }
      return connection
    } catch (cause) {
      const message = errorText(cause)
      this.output.appendLine(`Connection failed: ${message}`)
      this.status = { status: "error", message }
      return undefined
    }
  }
}

/** One chat: a webview in the side bar or an editor tab, and the controller behind it. */
class Chat {
  controller: Controller | undefined
  private starting: Promise<Controller | undefined> | undefined
  /** Permission prompts whose diff was already opened, so each opens once. */
  private readonly shown = new Set<string>()
  private title: string | undefined

  constructor(
    private readonly app: App,
    private readonly webview: vscode.Webview,
    onFocus: (listener: () => void) => void,
    private readonly retitle?: (title: string | undefined) => void,
  ) {
    const root = vscode.Uri.joinPath(app.context.extensionUri, "dist")
    webview.options = { enableScripts: true, localResourceRoots: [root] }
    webview.html = page(webview, root)
    webview.onDidReceiveMessage((message: Request) => {
      app.touch(this)
      void this.request(message)
    })
    onFocus(() => app.touch(this))
    app.register(this)
    void this.ready()
  }

  ready() {
    if (this.controller) return Promise.resolve(this.controller)
    this.starting ??= this.start().finally(() => {
      this.starting = undefined
    })
    return this.starting
  }

  disconnect() {
    this.controller?.dispose()
    this.controller = undefined
  }

  dispose() {
    this.disconnect()
    this.app.unregister(this)
  }

  async request(message: Request) {
    if (message.type === "reconnect") return this.app.reconnect()
    if (message.type === "setup") return this.app.terminal(["setup"], "RockyCode setup")
    if (message.type === "createAgent") return this.app.createAgent()
    if (message.type === "openInTab") return this.app.openTab()
    if (message.type === "ready" && !this.controller) return this.renderStatus(this.app.connectionStatus)
    const controller = await this.ready()
    if (!controller) return
    await controller.handle(message).catch((cause) => this.app.error(errorText(cause)))
  }

  post(update: Update) {
    void this.webview.postMessage(update)
  }

  private async start() {
    this.renderStatus({ status: "connecting" })
    const connection = await this.app.connect()
    if (!connection) return void this.renderStatus(this.app.connectionStatus)
    const directory = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd()
    const controller = new Controller(connection.client, directory, this.host())
    this.controller = controller
    controller.setEditor(this.app.currentEditor)
    await controller.start().catch((cause) => this.app.error(errorText(cause)))
    return controller
  }

  private host(): Host {
    return {
      render: (state) => {
        this.post({ type: "state", state })
        this.onState(state)
      },
      post: (update) => this.post(update),
      openFile: (file, line) => void openFile(file, line),
      openDiff: (file, patch, isProposed) =>
        void openDiff(file, patch, isProposed).catch((cause) => this.app.error(errorText(cause))),
      pickFiles: pickFiles,
      createAgent: () => void this.app.createAgent(),
      setup: () => this.app.terminal(["setup"], "RockyCode setup"),
      reconnect: () => void this.app.reconnect(),
      defaultMode: () => (setting("autoApproveEdits", false) ? "auto" : setting<Mode>("initialMode", "ask")),
      savePaste: (name, _mime, data) => this.app.savePaste(name, data),
      openInTab: () => this.app.openTab(),
      error: (message) => this.app.error(message),
    }
  }

  /** Side effects of a new state: the tab title, and opening the diff of an edit waiting for approval. */
  private onState(state: State) {
    if (state.title !== this.title) {
      this.title = state.title
      this.retitle?.(state.title)
    }
    if (!setting("openDiffOnPermission", true)) return
    for (const permission of state.permissions) {
      if (this.shown.has(permission.id)) continue
      this.shown.add(permission.id)
      const file = permission.files[0]
      if (file) void openDiff(file.file, file.patch, true).catch(() => undefined)
    }
  }

  /** The panel before there is a controller: only the connection status means anything. */
  private renderStatus(connection: State["connection"]) {
    if (this.controller) return this.post({ type: "state", state: this.controller.snapshot })
    this.post({
      type: "state",
      state: {
        connection,
        directory: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "",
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
        mode: "ask",
        commands: [],
        includeEditor: true,
      },
    })
  }
}

function setting<T>(key: string, fallback: T): T {
  return vscode.workspace.getConfiguration("rockycode").get<T>(key, fallback)
}

function relative(file: string) {
  return vscode.workspace.asRelativePath(file, false)
}

/** The active editor as context: its selected lines, or just the file. */
function editorContext(): EditorContext | undefined {
  const editor = vscode.window.activeTextEditor
  if (!editor || editor.document.uri.scheme !== "file") return undefined
  if (editor.selection.isEmpty) return { label: relative(editor.document.uri.fsPath), path: editor.document.uri.fsPath }
  return selectionContext(editor)
}

function selectionContext(editor: vscode.TextEditor) {
  const selection = editor.selection
  const start = selection.start.line + 1
  // A selection ending at the start of a line doesn't include that line.
  const end =
    selection.end.character === 0 && selection.end.line > selection.start.line
      ? selection.end.line
      : selection.end.line + 1
  const range = new vscode.Range(start - 1, 0, end - 1, editor.document.lineAt(end - 1).text.length)
  const file = editor.document.uri.fsPath
  return {
    label: `${relative(file)}:${start}-${end}`,
    path: file,
    range: { start, end },
    text: editor.document.getText(range),
    language: editor.document.languageId,
  }
}

/** A path from the server: absolute, or relative to the workspace. */
function resolve(file: string) {
  if (path.isAbsolute(file)) return vscode.Uri.file(file)
  const folder = vscode.workspace.workspaceFolders?.[0]
  return folder ? vscode.Uri.joinPath(folder.uri, file) : vscode.Uri.file(file)
}

async function openFile(file: string, line?: number) {
  const editor = await vscode.window.showTextDocument(resolve(file), { preview: true })
  if (line === undefined) return
  const position = new vscode.Position(Math.max(0, line - 1), 0)
  editor.selection = new vscode.Selection(position, position)
  editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter)
}

/**
 * Opens VS Code's diff editor for one change. For an applied change the right side is the real file, so it can be edited
 * there; the left is rebuilt by reversing the patch. For a proposed change the left is the file and the right the result.
 */
async function openDiff(file: string, patch: string, isProposed: boolean) {
  const uri = resolve(file)
  const current = await vscode.workspace.fs.readFile(uri).then(
    (bytes) => Buffer.from(bytes).toString("utf8"),
    () => "",
  )
  const name = path.basename(uri.fsPath)
  const key = randomBytes(4).toString("hex")
  const virtual = (label: string, text: string) => {
    const target = vscode.Uri.from({ scheme, path: `/${label}/${name}`, query: key })
    contents.set(target.toString(), text)
    return target
  }
  const options = { preview: true, preserveFocus: true }
  if (isProposed) {
    const after = proposed(current, patch)
    if (after === undefined) throw new Error(`The proposed change no longer fits ${name}; it was changed since.`)
    await vscode.commands.executeCommand(
      "vscode.diff",
      virtual("current", current),
      virtual("proposed", after),
      `${name} (proposed by RockyCode)`,
      options,
    )
    return
  }
  const before = original(current, patch)
  if (before === undefined) throw new Error(`${name} was changed again since, so its earlier version can't be rebuilt.`)
  await vscode.commands.executeCommand(
    "vscode.diff",
    virtual("before", before),
    uri,
    `${name} (RockyCode's changes)`,
    options,
  )
}

async function pickFiles(): Promise<readonly Attachment[]> {
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: true,
    defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
    openLabel: "Attach",
  })
  return (picked ?? []).map((uri, index) => ({ id: `pick${index}`, label: relative(uri.fsPath), path: uri.fsPath }))
}

async function unusedFile(directory: vscode.Uri, name: string) {
  const base = slug(name) || "agent"
  for (let index = 1; ; index++) {
    const file = vscode.Uri.joinPath(directory, `${index === 1 ? base : `${base}-${index}`}.md`)
    const exists = await vscode.workspace.fs.stat(file).then(
      () => true,
      () => false,
    )
    if (!exists) return file
  }
}

function page(webview: vscode.Webview, root: vscode.Uri) {
  const nonce = randomBytes(16).toString("base64")
  const script = webview.asWebviewUri(vscode.Uri.joinPath(root, "webview.js"))
  const style = webview.asWebviewUri(vscode.Uri.joinPath(root, "webview.css"))
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: blob:; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${style}">
<title>RockyCode</title>
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`
}

// Agents go in .rockycode, unless the project only has the older .opencode folder.
async function projectFolder(root: vscode.Uri) {
  const exists = (name: string) =>
    vscode.workspace.fs.stat(vscode.Uri.joinPath(root, name)).then(
      () => true,
      () => false,
    )
  if (await exists(".rockycode")) return ".rockycode"
  if (await exists(".opencode")) return ".opencode"
  return ".rockycode"
}
