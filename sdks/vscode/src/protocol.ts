// Messages between the extension host and the chat webview. Both sides import these types; nothing here runs.

export type ToolState =
  | { readonly status: "streaming"; readonly input?: string }
  | { readonly status: "running"; readonly input: Record<string, unknown> }
  | {
      readonly status: "completed"
      readonly input: Record<string, unknown>
      readonly output: string
      readonly metadata?: Record<string, unknown>
    }
  | { readonly status: "error"; readonly input: Record<string, unknown>; readonly error: string }

export type Block =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "reasoning"; readonly text: string; readonly done: boolean }
  | { readonly type: "tool"; readonly id: string; readonly name: string; readonly state: ToolState }

export type Message =
  | {
      readonly type: "user"
      readonly id: string
      readonly text: string
      readonly files: readonly { readonly name: string; readonly uri: string }[]
    }
  | {
      readonly type: "assistant"
      readonly id: string
      readonly agent: string
      readonly model: string
      readonly blocks: readonly Block[]
      readonly error?: string
      readonly done: boolean
    }
  | { readonly type: "notice"; readonly id: string; readonly text: string }

export type SessionSummary = {
  readonly id: string
  readonly title: string
  readonly updated: number
}

export type Choice = { readonly id: string; readonly label: string; readonly detail?: string }

/** One file's change as a unified patch. */
export type FilePatch = {
  readonly file: string
  readonly patch: string
  readonly additions: number
  readonly deletions: number
}

export type Permission = {
  readonly id: string
  readonly sessionID: string
  readonly action: string
  readonly resources: readonly string[]
  readonly message?: string
  /** Whether "always" can be offered: the server lists the patterns it would save. */
  readonly canSave: boolean
  /** For an edit: the change it would make. */
  readonly files: readonly FilePatch[]
}

export type FormField = {
  readonly key: string
  readonly title: string
  readonly description?: string
  readonly kind: "text" | "number" | "boolean" | "choice" | "multi"
  readonly options: readonly { readonly value: string; readonly label: string }[]
  readonly required: boolean
  readonly default?: string | number | boolean | readonly string[]
}

export type Form = {
  readonly id: string
  readonly sessionID: string
  readonly title: string
  readonly fields: readonly FormField[]
}

/** Context waiting to go out with the next prompt: a file, or lines of one. */
export type Attachment = {
  readonly id: string
  readonly label: string
  readonly path: string
  readonly range?: { readonly start: number; readonly end: number }
  readonly text?: string
  readonly language?: string
}

/** How edits are approved: ask each time, allow them, or plan without editing (the plan agent). */
export type Mode = "ask" | "auto" | "plan"

/** Something `/` can run: a built-in action, a project command, or a skill. */
export type Command = {
  readonly name: string
  readonly description?: string
  readonly kind: "builtin" | "command" | "skill"
  /** For a skill: its ID, sent with the prompt. */
  readonly id?: string
}

/** The editor the user was last in, sent along with the next prompt unless they turn it off. */
export type EditorContext = {
  readonly label: string
  readonly path: string
  readonly range?: { readonly start: number; readonly end: number }
  readonly text?: string
  readonly language?: string
}

export type Change = {
  readonly file: string
  readonly additions: number
  readonly deletions: number
  readonly status: "added" | "deleted" | "modified"
}

export type State = {
  readonly connection: { readonly status: "connecting" | "ready" | "error"; readonly message?: string }
  readonly directory: string
  readonly sessionID?: string
  readonly title?: string
  readonly sessions: readonly SessionSummary[]
  readonly messages: readonly Message[]
  readonly running: boolean
  readonly models: readonly Choice[]
  readonly agents: readonly Choice[]
  readonly model?: string
  readonly agent: string
  readonly permissions: readonly Permission[]
  readonly forms: readonly Form[]
  readonly attachments: readonly Attachment[]
  readonly changes: readonly Change[]
  readonly view: "chat" | "history"
  readonly mode: Mode
  readonly commands: readonly Command[]
  readonly editor?: EditorContext
  readonly includeEditor: boolean
  /** Tokens in the model's context after the last step, and the model's limit when known. */
  readonly context?: { readonly used: number; readonly limit?: number }
  /** Set while a rewind can still be undone: messages from this one on are hidden and their file changes undone. */
  readonly rewound?: string
}

/** Webview to host. */
export type Request =
  | { readonly type: "ready" }
  /** `mentions` are the files picked with `@`, as workspace-relative paths written as `@path` in the text. */
  | { readonly type: "send"; readonly text: string; readonly mentions: readonly string[] }
  | { readonly type: "command"; readonly name: string; readonly text: string }
  | { readonly type: "mode"; readonly mode: Mode }
  | { readonly type: "searchFiles"; readonly query: string; readonly token: number }
  | { readonly type: "toggleEditor" }
  | { readonly type: "rewind"; readonly messageID: string }
  | { readonly type: "undoRewind" }
  | { readonly type: "fork"; readonly messageID: string }
  | { readonly type: "compact" }
  /** A pasted or dropped file, read in the webview. */
  | { readonly type: "paste"; readonly name: string; readonly mime: string; readonly data: string }
  /** Files dropped from the Explorer or the OS, as URIs. */
  | { readonly type: "dropUris"; readonly uris: readonly string[] }
  | { readonly type: "openInTab" }
  | { readonly type: "stop" }
  | { readonly type: "newChat" }
  | { readonly type: "openSession"; readonly id: string }
  | { readonly type: "deleteSession"; readonly id: string }
  | { readonly type: "view"; readonly view: "chat" | "history" }
  | { readonly type: "permission"; readonly id: string; readonly decision: "once" | "always" | "reject" }
  | {
      readonly type: "form"
      readonly id: string
      readonly answer: Record<string, string | number | boolean | string[]>
    }
  | { readonly type: "cancelForm"; readonly id: string }
  | { readonly type: "model"; readonly id: string }
  | { readonly type: "agent"; readonly id: string }
  | { readonly type: "attachFile" }
  | { readonly type: "removeAttachment"; readonly id: string }
  | { readonly type: "openFile"; readonly path: string; readonly line?: number }
  /** A file the session changed, against how it was before. */
  | { readonly type: "openDiff"; readonly file: string }
  /** A change shown with the message or permission it came with; `proposed` when it is not applied yet. */
  | { readonly type: "openPatch"; readonly file: string; readonly patch: string; readonly proposed: boolean }
  | { readonly type: "createAgent" }
  | { readonly type: "setup" }
  | { readonly type: "reconnect" }

/** Host to webview. */
export type Update =
  | { readonly type: "state"; readonly state: State }
  | { readonly type: "focus" }
  /** Results for a `searchFiles` request with the same token. */
  | {
      readonly type: "files"
      readonly token: number
      readonly results: readonly { readonly path: string; readonly directory: boolean }[]
    }
  /** Puts text in the input box, e.g. the prompt a rewind took back. */
  | { readonly type: "draft"; readonly text: string }
