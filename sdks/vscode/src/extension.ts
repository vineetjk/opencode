import "./polyfill"
import { randomBytes } from "node:crypto"
import path from "node:path"
import * as vscode from "vscode"
import { draft, render, slug } from "./core/agents"
import { connect, resolveExecutable, type Connection } from "./core/connection"
import { Controller, errorText, parseModel, type Host } from "./core/controller"
import { original, proposed } from "./core/patch"
import type { Attachment, Request, State, Update } from "./protocol"

const scheme = "rockycoder-original"

/** The text shown on the left of a diff, by URI: the file before a change, or as it is now for a proposed one. */
const contents = new Map<string, string>()

export function activate(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel("RockyCoder")
  const panel = new ChatPanel(context, output)
  context.subscriptions.push(
    output,
    panel,
    vscode.window.registerWebviewViewProvider("rockycoder.chat", panel, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.workspace.registerTextDocumentContentProvider(scheme, {
      provideTextDocumentContent: (uri) => contents.get(uri.toString()) ?? "",
    }),
    vscode.commands.registerCommand("rockycoder.focus", () => panel.reveal()),
    vscode.commands.registerCommand("rockycoder.newChat", async () => {
      await panel.reveal()
      ;(await panel.controller())?.newChat()
    }),
    vscode.commands.registerCommand("rockycoder.history", async () => {
      await panel.reveal()
      await panel.request({ type: "view", view: "history" })
    }),
    vscode.commands.registerCommand("rockycoder.addSelection", () => panel.addSelection()),
    vscode.commands.registerCommand("rockycoder.addFile", (uri?: vscode.Uri, selected?: vscode.Uri[]) =>
      panel.addFiles(uri, selected),
    ),
    vscode.commands.registerCommand("rockycoder.createAgent", () => panel.createAgent()),
    vscode.commands.registerCommand("rockycoder.showChanges", () => panel.showChanges()),
    vscode.commands.registerCommand("rockycoder.setup", () => panel.terminal(["setup"], "RockyCoder setup")),
    vscode.commands.registerCommand("rockycoder.openTerminal", () => panel.terminal([], "RockyCoder")),
    vscode.commands.registerCommand("rockycoder.reconnect", () => panel.reconnect()),
  )
}

export function deactivate() {}

/** The chat view in the side bar: connects on first show, then hands everything else to the controller. */
class ChatPanel implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined
  private connection: Connection | undefined
  private current: Controller | undefined
  private connecting: Promise<Controller | undefined> | undefined
  private status: State["connection"] = { status: "connecting" }

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
  ) {}

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view
    const root = vscode.Uri.joinPath(this.context.extensionUri, "dist")
    view.webview.options = { enableScripts: true, localResourceRoots: [root] }
    view.webview.html = page(view.webview, root)
    view.webview.onDidReceiveMessage((message: Request) => void this.request(message))
    view.onDidDispose(() => {
      this.view = undefined
    })
    void this.controller()
  }

  dispose() {
    this.current?.dispose()
  }

  async reveal() {
    await vscode.commands.executeCommand("rockycoder.chat.focus")
    this.post({ type: "focus" })
  }

  /** The connected controller, connecting first when needed. Undefined when the service can't be reached. */
  controller() {
    if (this.current) return Promise.resolve(this.current)
    this.connecting ??= this.start().finally(() => {
      this.connecting = undefined
    })
    return this.connecting
  }

  async request(message: Request) {
    if (message.type === "reconnect") return this.reconnect()
    if (message.type === "setup") return this.terminal(["setup"], "RockyCoder setup")
    if (message.type === "createAgent") return this.createAgent()
    if (message.type === "ready" && !this.current) return this.renderStatus()
    const controller = await this.controller()
    if (!controller) return
    await controller.handle(message).catch((cause) => this.error(errorText(cause)))
  }

  async reconnect() {
    this.current?.dispose()
    this.current = undefined
    this.connection = undefined
    await this.controller()
  }

  async addSelection() {
    const editor = vscode.window.activeTextEditor
    if (!editor) return
    const controller = await this.controller()
    if (!controller) return
    const selection = editor.selection
    const file = editor.document.uri.fsPath
    const label = relative(file)
    if (selection.isEmpty) controller.attach({ label, path: file })
    else {
      const start = selection.start.line + 1
      // A selection ending at the start of a line doesn't include that line.
      const end =
        selection.end.character === 0 && selection.end.line > selection.start.line
          ? selection.end.line
          : selection.end.line + 1
      const range = new vscode.Range(start - 1, 0, end - 1, editor.document.lineAt(end - 1).text.length)
      controller.attach({
        label: `${label}:${start}-${end}`,
        path: file,
        range: { start, end },
        text: editor.document.getText(range),
        language: editor.document.languageId,
      })
    }
    await this.reveal()
  }

  async addFiles(uri?: vscode.Uri, selected?: vscode.Uri[]) {
    const uris = selected?.length
      ? selected
      : uri
        ? [uri]
        : vscode.window.activeTextEditor
          ? [vscode.window.activeTextEditor.document.uri]
          : []
    if (uris.length === 0) return
    const controller = await this.controller()
    if (!controller) return
    for (const item of uris) controller.attach({ label: relative(item.fsPath), path: item.fsPath })
    await this.reveal()
  }

  async createAgent() {
    const folder = vscode.workspace.workspaceFolders?.[0]
    if (!folder)
      return void vscode.window.showWarningMessage(
        "Open a folder first: agents are saved in the project's .opencode/agents folder.",
      )
    const task = await vscode.window.showInputBox({
      title: "Create an agent",
      prompt: "Describe the task this agent is for. RockyCoder writes its instructions and access rules.",
      placeHolder: "e.g. Review STM32 HAL code for blocking calls in interrupts and missing volatile qualifiers",
      ignoreFocusOut: true,
    })
    if (!task?.trim()) return
    const controller = await this.controller()
    if (!controller || !this.connection) return
    const client = this.connection.client
    const model = controller.snapshot.model ? parseModel(controller.snapshot.model) : undefined
    try {
      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "RockyCoder is writing the agent…",
          cancellable: false,
        },
        () => draft(client, task, model),
      )
      const directory = vscode.Uri.joinPath(folder.uri, ".opencode", "agents")
      await vscode.workspace.fs.createDirectory(directory)
      const file = await unusedFile(directory, result.name)
      await vscode.workspace.fs.writeFile(file, Buffer.from(render(result), "utf8"))
      await client.location.reload().catch(() => undefined)
      await vscode.window.showTextDocument(file, { preview: false })
      const name = path.basename(file.fsPath, ".md")
      vscode.window.showInformationMessage(
        `Agent "${name}" saved (${result.access} access). Pick it in the chat's agent list, or ask the main agent to use it. Edit the file to adjust it.`,
      )
    } catch (cause) {
      this.error(`Couldn't create the agent: ${errorText(cause)}`)
    }
  }

  async showChanges() {
    const controller = await this.controller()
    if (!controller) return
    const changes = controller.snapshot.changes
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
    if (picked) await this.request({ type: "openDiff", file: picked.label })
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
    if (args[0] === "setup") {
      const listener = vscode.window.onDidCloseTerminal((closed) => {
        if (closed !== terminal) return
        listener.dispose()
        void this.reconnect()
      })
    }
  }

  private async start() {
    const directory = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd()
    this.status = { status: "connecting" }
    this.renderStatus()
    try {
      this.connection = await connect(setting("executable", ""))
      this.output.appendLine(`Connected to ${this.connection.url} using ${this.connection.executable}`)
      const controller = new Controller(this.connection.client, directory, this.host())
      this.current = controller
      await controller.start()
      return controller
    } catch (cause) {
      const message = errorText(cause)
      this.output.appendLine(`Connection failed: ${message}`)
      this.current?.dispose()
      this.current = undefined
      this.status = { status: "error", message }
      this.renderStatus()
      return undefined
    }
  }

  private host(): Host {
    return {
      render: (state) => this.post({ type: "state", state }),
      openFile: (file, line) => void openFile(file, line),
      openDiff: (file, patch, isProposed) =>
        void openDiff(file, patch, isProposed).catch((cause) => this.error(errorText(cause))),
      pickFiles: pickFiles,
      createAgent: () => void this.createAgent(),
      setup: () => this.terminal(["setup"], "RockyCoder setup"),
      reconnect: () => void this.reconnect(),
      autoApproveEdits: () => setting("autoApproveEdits", false),
      error: (message) => this.error(message),
    }
  }

  /** The panel before there is a controller: only the connection status means anything. */
  private renderStatus() {
    if (this.current) return this.post({ type: "state", state: this.current.snapshot })
    this.post({
      type: "state",
      state: {
        connection: this.status,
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
      },
    })
  }

  private post(update: Update) {
    void this.view?.webview.postMessage(update)
  }

  private error(message: string) {
    this.output.appendLine(message)
    void vscode.window.showErrorMessage(`RockyCoder: ${message}`)
  }
}

function setting<T>(key: string, fallback: T): T {
  return vscode.workspace.getConfiguration("rockycoder").get<T>(key, fallback)
}

function relative(file: string) {
  return vscode.workspace.asRelativePath(file, false)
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
  if (isProposed) {
    const after = proposed(current, patch)
    if (after === undefined) throw new Error(`The proposed change no longer fits ${name}; it was changed since.`)
    await vscode.commands.executeCommand(
      "vscode.diff",
      virtual("current", current),
      virtual("proposed", after),
      `${name} (proposed change)`,
    )
    return
  }
  const before = original(current, patch)
  if (before === undefined) throw new Error(`${name} was changed again since, so its earlier version can't be rebuilt.`)
  await vscode.commands.executeCommand("vscode.diff", virtual("before", before), uri, `${name} (RockyCoder's changes)`)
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
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${style}">
<title>RockyCoder</title>
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`
}
