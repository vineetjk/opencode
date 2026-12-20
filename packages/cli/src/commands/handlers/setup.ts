import { confirm, intro, log, note, outro, password, select, spinner, text } from "@clack/prompts"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { EOL } from "node:os"
import path from "node:path"
import { Effect, Option, Schedule } from "effect"
import { applyEdits, modify, parse } from "jsonc-parser"
import type { OpenCodeClient } from "@opencode/client"
import { Egress } from "@opencode/util/egress"
import { Global } from "@opencode/util/global"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { handlePromptErrors, prompt, requireInteractive } from "../../ui/prompt"
import { errorMessage } from "../../util/error"
import { createClient, loadIntegrations, location, request } from "./auth/shared"
import { readStdin } from "../../util/io"
import { resolveConfigPath } from "./mcp/add"

// The package of every endpoint this menu manages: any server with an OpenAI-style /v1 API.
const compatible = "@opencode/ai/providers/openai-compatible"
const packages = new Set([compatible, `${compatible}/responses`])

type Endpoint = {
  readonly id: string
  readonly name: string
  readonly baseURL: string
  /** `settings.apiKeyHeader`, when the server takes the key in another header than `Authorization: Bearer`. */
  readonly header?: string
}

export default Runtime.handler(
  Commands.commands.setup,
  Effect.fn("cli.setup")((input) => {
    const key = Option.getOrUndefined(input.key)
    const removeKey = Option.getOrUndefined(input.removeKey)
    if (key !== undefined) return script(storeKey(key))
    if (removeKey !== undefined) return script(dropKey(removeKey))
    if (input.list) return script(listAll())
    return run().pipe(handlePromptErrors)
  }),
)

/** Runs one of the non-interactive actions the RockyCode Setup app uses: errors go to stderr with exit code 1. */
const script = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.asVoid,
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error) + EOL)
        process.exitCode = 1
      }),
    ),
  )

/** Saves the key on standard input for an endpoint already in the config, replacing the one saved before. */
const storeKey = Effect.fn("cli.setup.store-key")(function* (id: string) {
  if (process.stdin.isTTY) return yield* Effect.fail(new Error("Pass the API key on standard input"))
  const key = (yield* request(() => readStdin())).trim()
  if (!key) return yield* Effect.fail(new Error("No API key on standard input"))
  const client = yield* createClient()
  yield* reload(client)
  yield* saveKey(client, id, key).pipe(
    Effect.mapError(() => new Error(`${id} is not in the configuration RockyCode has loaded`)),
  )
  process.stdout.write(`Saved the API key for ${id}` + EOL)
})

const dropKey = Effect.fn("cli.setup.drop-key")(function* (id: string) {
  const client = yield* createClient()
  const integrations = yield* request((signal) => client.integration.list({ location }, { signal }))
  const credentials =
    integrations.data
      .find((integration) => integration.id === id)
      ?.connections.flatMap((connection) => (connection.type === "credential" ? [connection.id] : [])) ?? []
  yield* Effect.forEach(credentials, (credentialID) =>
    request((signal) => client.credential.remove({ credentialID }, { signal })),
  )
  yield* reload(client)
  process.stdout.write(`Removed ${credentials.length} saved key(s) for ${id}` + EOL)
})

/** The models RockyCode can use and where each integration's key comes from, without any secret. */
const listAll = Effect.fn("cli.setup.list")(function* () {
  const client = yield* createClient()
  yield* reload(client)
  const integrations = yield* loadIntegrations(client)
  const models = (yield* request((signal) => client.model.list({ location }, { signal }))).data
  const keys = Object.fromEntries(
    integrations.flatMap((integration) => {
      if (integration.connections.some((connection) => connection.type === "credential"))
        return [[integration.id, "stored"]]
      if (integration.connections.length > 0) return [[integration.id, "environment"]]
      return []
    }),
  )
  process.stdout.write(
    JSON.stringify({
      models: models.map((model) => ({
        providerID: model.providerID,
        id: model.id,
        name: model.name,
        context: model.limit.context,
        image: model.capabilities.input.includes("image"),
      })),
      keys,
    }) + EOL,
  )
})

const run = Effect.fn("cli.setup.run")(function* () {
  yield* requireInteractive("rockycode setup needs an interactive terminal")
  intro("RockyCode setup")
  const global = yield* Global.Service
  const file = yield* Effect.promise(() => resolveConfigPath(global.config))
  const client = yield* createClient()
  while (true) {
    const config = yield* load(file)
    const endpoints = list(config)
    const action = yield* prompt<string>(() =>
      select<string>({
        message: "What do you want to do?",
        options: [
          { value: "add", label: "Add a model endpoint", hint: "base URL and API key" },
          ...endpoints.map((endpoint) => ({
            value: `edit:${endpoint.id}`,
            label: `Edit ${endpoint.name}`,
            hint: endpoint.baseURL,
          })),
          ...(endpoints.length > 0
            ? [
                { value: "default", label: "Choose the default model" },
                { value: "models", label: "Show available models" },
                { value: "remove", label: "Remove an endpoint" },
              ]
            : []),
          { value: "done", label: "Done" },
        ],
      }),
    )
    if (action === "done") break
    if (action === "add") yield* edit(client, file, endpoints, undefined)
    if (action.startsWith("edit:"))
      yield* edit(
        client,
        file,
        endpoints,
        endpoints.find((endpoint) => `edit:${endpoint.id}` === action),
      )
    if (action === "default") yield* chooseDefault(client, file, endpoints)
    if (action === "models") yield* showModels(client, endpoints)
    if (action === "remove") yield* remove(client, file, endpoints)
  }
  outro(`Saved in ${file}`)
})

const edit = Effect.fn("cli.setup.edit")(function* (
  client: OpenCodeClient,
  file: string,
  endpoints: readonly Endpoint[],
  current: Endpoint | undefined,
) {
  const details = yield* ask(endpoints, current)
  if (!details) return
  const progress = spinner()
  progress.start("Saving...")
  yield* update(file, (text) => {
    const named = edits(text, ["providers", details.id, "name"], details.name)
    const packaged = current ? named : edits(named, ["providers", details.id, "package"], compatible)
    const located = edits(packaged, ["providers", details.id, "settings", "baseURL"], details.baseURL)
    return edits(located, ["providers", details.id, "settings", "apiKeyHeader"], details.header)
  })
  yield* reload(client)
  if (details.key) yield* saveKey(client, details.id, details.key)
  const models = yield* waitForModels(client, details.id)
  progress.stop(`Saved ${details.name}`)
  if (models.length > 0) note(models.map(describe).join("\n"), `${details.name}: ${models.length} model(s) available`)
  if (models.length === 0)
    log.warn("No chat models are listed yet. Check the URL and key, then choose Show available models.")

  const config = yield* load(file)
  if (models.length > 0 && !hasDefault(config, list(config))) {
    log.info("Choose the model new sessions use.")
    yield* chooseDefault(client, file, list(config))
  }
})

/** Asks for the endpoint's details and checks them, until they work or the user saves or cancels anyway. */
const ask = Effect.fn("cli.setup.ask")(function* (endpoints: readonly Endpoint[], current: Endpoint | undefined) {
  while (true) {
    const name = current
      ? current.name
      : yield* prompt<string>(() =>
          text({
            message: "Name for this endpoint",
            placeholder: "e.g. LLM, Vision, Coder",
            validate: (value) => {
              if (!slug(value ?? "")) return "Use letters or numbers"
              if (endpoints.some((endpoint) => endpoint.id === providerID(value ?? ""))) return "That name is taken"
            },
          }),
        )
    const input = yield* prompt<string>(() =>
      text({
        message: "Base URL of the OpenAI-compatible API",
        placeholder: "e.g. http://10.0.0.21:8000/v1",
        initialValue: current?.baseURL,
        validate: (value) => (normalizeURL(value ?? "") ? undefined : "Enter an http:// or https:// URL"),
      }),
    )
    const baseURL = normalizeURL(input) ?? input
    const key = yield* prompt<string>(() =>
      password({
        message: current
          ? "API key (leave empty to keep the current one)"
          : "API key (leave empty if the endpoint has none)",
      }),
    )
    const details = { id: current?.id ?? providerID(name), name, baseURL, key, header: current?.header }

    yield* allowHost(new URL(baseURL).hostname)
    // The saved key can't be read back, so an edit that keeps it is checked by the model list after saving.
    if (current && !key) return details
    const check = yield* test(baseURL, key)
    if (!check.error) {
      log.success(`Connected. The server lists ${check.models.length} model(s).`)
      if (check.header)
        log.info(`The server takes the key in the ${check.header} header, so RockyCode will send it there.`)
      return { ...details, header: check.header }
    }
    log.error(check.error)
    const next = yield* prompt<string>(() =>
      select<string>({
        message: "What now?",
        options: [
          { value: "retry", label: "Enter the details again" },
          { value: "save", label: "Save anyway" },
          { value: "cancel", label: "Cancel" },
        ],
      }),
    )
    if (next === "save") return details
    if (next === "cancel") return undefined
  }
})

const chooseDefault = Effect.fn("cli.setup.default")(function* (
  client: OpenCodeClient,
  file: string,
  endpoints: readonly Endpoint[],
) {
  const models = yield* listModels(client, endpoints)
  if (models.length === 0) return log.warn("No models are available yet.")
  const current = (yield* load(file)).model
  const choice = yield* prompt<string>(() =>
    select<string>({
      message: "Default model",
      options: models.map((model) => ({
        value: `${model.providerID}/${model.id}`,
        label: `${model.providerID.replace(/^company-/, "")} / ${model.name}`,
        hint: model.capabilities.input.includes("image") ? "reads images" : undefined,
      })),
      initialValue: typeof current === "string" ? current : undefined,
    }),
  )
  yield* update(file, (text) => edits(text, ["model"], choice))
  yield* reload(client)
  log.success(`Default model: ${choice}`)
})

const showModels = Effect.fn("cli.setup.models")(function* (client: OpenCodeClient, endpoints: readonly Endpoint[]) {
  const models = yield* listModels(client, endpoints)
  if (models.length === 0) return log.warn("No models are available. Edit the endpoint to check its URL and key.")
  for (const endpoint of endpoints) {
    const own = models.filter((model) => model.providerID === endpoint.id)
    note(own.length > 0 ? own.map(describe).join("\n") : "No models", `${endpoint.name} (${endpoint.baseURL})`)
  }
})

const remove = Effect.fn("cli.setup.remove")(function* (
  client: OpenCodeClient,
  file: string,
  endpoints: readonly Endpoint[],
) {
  const id = yield* prompt<string>(() =>
    select<string>({
      message: "Remove which endpoint?",
      options: endpoints.map((endpoint) => ({ value: endpoint.id, label: endpoint.name, hint: endpoint.baseURL })),
    }),
  )
  const sure = yield* prompt<boolean>(() =>
    confirm({ message: "Remove it and its saved API key?", initialValue: false }),
  )
  if (!sure) return
  const config = yield* load(file)
  yield* update(file, (text) => {
    const next = edits(text, ["providers", id], undefined)
    return typeof config.model === "string" && config.model.startsWith(`${id}/`)
      ? edits(next, ["model"], undefined)
      : next
  })
  const integrations = yield* request((signal) => client.integration.list({ location }, { signal }))
  const credentials =
    integrations.data
      .find((integration) => integration.id === id)
      ?.connections.flatMap((connection) => (connection.type === "credential" ? [connection.id] : [])) ?? []
  yield* Effect.forEach(credentials, (credentialID) =>
    request((signal) => client.credential.remove({ credentialID }, { signal })),
  )
  yield* reload(client)
  log.success("Removed")
})

/** Offers to add a public host to the network allowlist, since this build blocks it otherwise. */
const allowHost = Effect.fn("cli.setup.allow")(function* (host: string) {
  const allowed = [
    ...Egress.patterns(),
    ...Egress.systemFiles().flatMap(Egress.readFile),
    ...Egress.readFile(Egress.userFile()),
  ]
  if (Egress.allowed(host, allowed)) return
  const yes = yield* prompt<boolean>(() =>
    confirm({
      message: `${host} is not a private network address, so RockyCode blocks it. Allow RockyCode to connect to it?`,
      initialValue: true,
    }),
  )
  if (!yes) return log.warn(`Requests to ${host} will be blocked.`)
  Egress.allowHost(host)
  log.success(`Allowed ${host} (listed in ${Egress.userFile()})`)
})

// Where a key can go, in the order they are tried: the OpenAI standard first, then the usual gateway headers
// (Azure and API Management use `api-key`, Kong uses `apikey`).
const keyHeaders = [undefined, "api-key", "x-api-key", "apikey"] as const

/**
 * Asks the endpoint for its model list, so a wrong URL or key shows up before anything is saved. When the server
 * refuses the key as `Authorization: Bearer`, the other headers are tried, and the one it accepts is returned.
 */
const test = Effect.fn("cli.setup.test")(function* (baseURL: string, key: string) {
  const progress = spinner()
  progress.start(`Checking ${baseURL}/models`)
  const result = yield* Effect.tryPromise(async () => {
    for (const header of key ? keyHeaders : [undefined]) {
      const response = await fetch(`${baseURL}/models`, {
        headers: {
          accept: "application/json",
          ...(key ? (header ? { [header]: key } : { authorization: `Bearer ${key}` }) : {}),
        },
        signal: AbortSignal.timeout(15_000),
      })
      if (response.status === 401 || response.status === 403) continue
      if (!response.ok) return failed(`The server answered HTTP ${response.status}.`)
      const body: unknown = await response.json()
      const data = typeof body === "object" && body !== null && "data" in body ? body.data : undefined
      if (!Array.isArray(data)) return failed("The server's /models answer is not a model list.")
      return { error: undefined, models: data, header }
    }
    return failed(
      key
        ? "The server refused the API key in every header tried (Authorization: Bearer, api-key, x-api-key, apikey)."
        : "The server needs an API key.",
    )
  }).pipe(Effect.catch((cause) => Effect.succeed(failed(`Could not reach ${baseURL}: ${errorMessage(cause)}`))))
  progress.stop(result.error ? "Check failed" : "Check passed", result.error ? 1 : 0)
  return result
})

function failed(error: string) {
  return { error, models: [] as unknown[], header: undefined as string | undefined }
}

const saveKey = Effect.fn("cli.setup.key")(function* (client: OpenCodeClient, id: string, key: string) {
  // The server lists the endpoint's integration once it has read the new config.
  yield* request((signal) => client.integration.list({ location }, { signal })).pipe(
    Effect.flatMap((response) =>
      response.data.some((integration) => integration.id === id)
        ? Effect.void
        : Effect.fail(new Error("integration not loaded yet")),
    ),
    Effect.retry({ times: 40, schedule: Schedule.spaced("250 millis") }),
  )
  const previous =
    (yield* request((signal) => client.integration.list({ location }, { signal }))).data
      .find((integration) => integration.id === id)
      ?.connections.flatMap((connection) => (connection.type === "credential" ? [connection.id] : [])) ?? []
  yield* request((signal) => client.integration.connect.key({ integrationID: id, key, location }, { signal }))
  // One key per endpoint: the new one replaces any saved before.
  yield* Effect.forEach(previous, (credentialID) =>
    request((signal) => client.credential.remove({ credentialID }, { signal })),
  )
})

const waitForModels = Effect.fn("cli.setup.wait")(function* (client: OpenCodeClient, id: string) {
  // Discovery runs in the background after a config change, so give it a moment.
  const attempt = Effect.gen(function* () {
    const response = yield* request((signal) => client.model.list({ location }, { signal }))
    const models = response.data.filter((model) => model.providerID === id)
    if (models.length === 0) return yield* Effect.fail(new Error("no models yet"))
    return models
  })
  return yield* attempt.pipe(
    Effect.retry({ times: 40, schedule: Schedule.spaced("500 millis") }),
    Effect.catch(() => Effect.succeed([])),
  )
})

const listModels = Effect.fn("cli.setup.list")(function* (client: OpenCodeClient, endpoints: readonly Endpoint[]) {
  const response = yield* request((signal) => client.model.list({ location }, { signal }))
  return response.data.filter((model) => endpoints.some((endpoint) => endpoint.id === model.providerID))
})

const reload = (client: OpenCodeClient) => request((signal) => client.location.reload({ signal })).pipe(Effect.ignore)

function describe(model: { readonly id: string; readonly capabilities: { readonly input: readonly string[] } }) {
  return model.capabilities.input.includes("image") ? `${model.id}  (reads images)` : model.id
}

type Config = { readonly model?: unknown; readonly providers?: Record<string, unknown> }

const load = (file: string) =>
  Effect.promise(async (): Promise<Config> => {
    const text = await readFile(file, "utf8").catch(() => "{}")
    const value: unknown = parse(text, [], { allowTrailingComma: true })
    return typeof value === "object" && value !== null ? (value as Config) : {}
  })

const update = (file: string, change: (text: string) => string) =>
  Effect.promise(async () => {
    const text = await readFile(file, "utf8").catch(() => "{}")
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, change(text))
  })

function edits(text: string, path: (string | number)[], value: unknown) {
  return applyEdits(text, modify(text, path, value, { formattingOptions: { tabSize: 2, insertSpaces: true } }))
}

/** The endpoints this menu manages: config providers using the OpenAI-compatible package with a base URL. */
function list(config: Config): Endpoint[] {
  return Object.entries(config.providers ?? {}).flatMap(([id, value]) => {
    const provider = value as {
      name?: unknown
      package?: unknown
      settings?: { baseURL?: unknown; apiKeyHeader?: unknown }
    }
    if (typeof provider.package !== "string" || !packages.has(provider.package)) return []
    const baseURL = provider.settings?.baseURL
    if (typeof baseURL !== "string") return []
    const header = provider.settings?.apiKeyHeader
    return [
      {
        id,
        name: typeof provider.name === "string" && provider.name ? provider.name : id,
        baseURL,
        header: typeof header === "string" && header ? header : undefined,
      },
    ]
  })
}

function hasDefault(config: Config, endpoints: readonly Endpoint[]) {
  return (
    typeof config.model === "string" && endpoints.some((endpoint) => String(config.model).startsWith(`${endpoint.id}/`))
  )
}

function slug(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

// The managed policy allows `company-*` providers, so every endpoint gets that prefix.
function providerID(name: string) {
  const id = slug(name)
  return id.startsWith("company-") ? id : `company-${id}`
}

/** A base URL ending in its API version, e.g. `http://host:8000/v1`; a bare host gets `/v1`. */
function normalizeURL(value: string) {
  const trimmed = value.trim().replace(/\/+$/, "")
  if (!URL.canParse(trimmed)) return undefined
  const url = new URL(trimmed)
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
  if (url.pathname === "/" || url.pathname === "") return `${trimmed}/v1`
  return trimmed
}
