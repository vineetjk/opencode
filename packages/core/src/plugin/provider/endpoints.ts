export * as EndpointDiscovery from "./endpoints.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Document, type Entry } from "@opencode/schema/config"
import { Effect, FiberSet, Schedule, Stream } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { Bus } from "../../bus.js"
import { Config } from "../../config.js"
import { ConfigIntegration } from "../../config/integration.js"
import { Credential } from "../../credential.js"
import { Model } from "../../model.js"
import { foldSettings } from "./configured.js"
import { activeCredential } from "./credential-settings.js"

/**
 * Lists the models of every OpenAI-compatible endpoint defined in config by asking its `/models` route, so a provider
 * needs only a base URL and a key. Explicit `models` entries in config still apply on top: this plugin runs just
 * before the config provider plugin, which overlays them.
 */

const packages = new Set([
  "@opencode/ai/providers/openai-compatible",
  "@opencode/ai/providers/openai-compatible/responses",
])
const interval = "5 minutes"
const requestTimeout = "15 seconds"

// Names that usually mean a model reads images. A wrong guess is fixed with `capabilities.input` in config.
const visionName =
  /(^|[^a-z])(vl|vlm|vision|llava|pixtral|omni|internvl|minicpm-?v|molmo|idefics|glm-?4\.?\d*v|cogvlm|gemma-?3|llama-?4|mistral-small-3|kimi-vl|ui-tars)([^a-z]|$)/i
// Models that cannot chat: embeddings, rerankers, speech and image generation.
const notChat = /(embed|rerank|whisper|(^|[^a-z])tts([^a-z]|$)|speech|transcri|dall-?e|stable-?diffusion|flux|clip)/i

export type Endpoint = {
  readonly id: string
  /** The provider's `name` in config, such as "Company VLM". */
  readonly name?: string
  readonly baseURL: string
  readonly apiKey?: string
  /** `settings.apiKeyHeader`: the header the key goes in instead of `Authorization: Bearer`. */
  readonly apiKeyHeader?: string
  readonly env: readonly string[]
  /** Config keys naming a server model under another name, by server model ID. They take its place in the list. */
  readonly aliases: ReadonlyMap<string, readonly string[]>
}

export type Discovered = {
  readonly id: string
  readonly name?: string
  readonly context?: number
  readonly vision: boolean
}

export const Plugin = define({
  id: "opencode.provider.endpoints",
  effect: Effect.fn(function* (ctx) {
    const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const config = yield* Config.Service
    const bus = yield* Bus.Service
    const state = {
      endpoints: endpoints(yield* config.entries()),
      models: new Map<string, readonly Discovered[]>(),
      failing: new Set<string>(),
    }

    yield* ctx.provider.transform((providers) => {
      const own = new Set(state.endpoints.map((endpoint) => endpoint.id))
      // What the bundled catalog says about a model the server doesn't describe, read once per transform when needed.
      let catalog: ReadonlyMap<string, boolean> | undefined
      const catalogSays = (id: string) => {
        catalog ??= catalogVision(providers.list().filter((record) => !own.has(record.provider.id)))
        return catalog.get(catalogKey(id)) ?? false
      }
      for (const endpoint of state.endpoints) {
        // An endpoint named for vision ("company-vlm", "Vision") serves image models whatever its models are called.
        const visionEndpoint =
          visionName.test(endpoint.id) || (endpoint.name !== undefined && visionName.test(endpoint.name))
        for (const item of state.models.get(endpoint.id) ?? []) {
          const vision = item.vision || visionEndpoint || catalogSays(item.id)
          // Creates the provider when needed; the config provider plugin then sets its name, package and settings.
          for (const id of endpoint.aliases.get(item.id) ?? [item.id])
            providers.models.update(endpoint.id, id, (model) => {
              model.modelID = Model.ID.make(item.id)
              model.name = item.name ?? item.id
              model.capabilities = { tools: true, input: vision ? ["text", "image"] : ["text"], output: ["text"] }
              // Unreported limits fall back to sizes most local deployments can serve, not the 200k catalog default.
              const context = item.context ?? 32_768
              model.limit = { context, output: Math.min(32_000, Math.floor(context / 4)) }
            })
        }
      }
    })

    const discover = Effect.fn("EndpointDiscovery.discover")(function* (endpoint: Endpoint) {
      const { credential } = yield* activeCredential(ctx, endpoint.id)
      const key =
        credential?.type === "key"
          ? credential.key
          : (endpoint.apiKey ?? endpoint.env.map((name) => process.env[name]).find(Boolean))
      const request = HttpClientRequest.get(`${endpoint.baseURL}/models`).pipe(
        HttpClientRequest.acceptJson,
        (request) => {
          if (!key) return request
          if (endpoint.apiKeyHeader) return HttpClientRequest.setHeader(request, endpoint.apiKeyHeader, key)
          return HttpClientRequest.bearerToken(request, key)
        },
      )
      const body = yield* http.execute(request).pipe(
        Effect.flatMap((response) => response.json),
        Effect.timeout(requestTimeout),
      )
      return parse(body)
    })

    const refresh = Effect.gen(function* () {
      const current = state.endpoints
      const results = yield* Effect.forEach(
        current,
        (endpoint) =>
          discover(endpoint).pipe(
            Effect.map((models) => ({ endpoint, models })),
            Effect.tap(() => Effect.sync(() => state.failing.delete(endpoint.id))),
            Effect.catch((cause) =>
              Effect.gen(function* () {
                // Keep the last inventory through an outage, and report each outage once.
                if (!state.failing.has(endpoint.id))
                  yield* Effect.logWarning("failed to list models", { provider: endpoint.id, cause })
                state.failing.add(endpoint.id)
                return { endpoint, models: state.models.get(endpoint.id) }
              }),
            ),
          ),
        { concurrency: "unbounded" },
      )
      // Config changed while the requests ran; the refresh it started applies instead.
      if (current !== state.endpoints) return
      const next = new Map(results.flatMap((item) => (item.models ? [[item.endpoint.id, item.models] as const] : [])))
      if (JSON.stringify([...next]) === JSON.stringify([...state.models])) return
      state.models = next
      yield* ctx.provider.reload()
    })

    const background = yield* FiberSet.make()
    yield* refresh.pipe(Effect.repeat(Schedule.spaced(interval)), Effect.forkScoped({ startImmediately: true }))
    yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
      Stream.runForEach(() =>
        Effect.gen(function* () {
          const next = endpoints(yield* config.entries())
          if (JSON.stringify(next, replacer) === JSON.stringify(state.endpoints, replacer)) return
          state.endpoints = next
          yield* FiberSet.run(background, refresh)
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
    // A key saved or removed with /connect or `opencode setup` changes what the endpoint lists.
    yield* bus.subscribe(Credential.Event.Updated).pipe(
      Stream.filter((event) => state.endpoints.some((endpoint) => endpoint.id === event.data.integrationID)),
      Stream.runForEach(() => FiberSet.run(background, refresh)),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})

/** The OpenAI-compatible providers user and project config define with a base URL. */
export function endpoints(entries: readonly Entry[]): readonly Endpoint[] {
  const documents = entries.filter(
    (entry): entry is Document => entry.type === "document" && !(entry instanceof ConfigIntegration.Document),
  )
  const ids = new Set(documents.flatMap((document) => Object.keys(document.info.providers ?? {})))
  return [...ids].flatMap((id) => {
    const declared = documents.map((document) => document.info.providers?.[id]).filter((item) => item !== undefined)
    const pkg = declared.findLast((item) => item.package !== undefined)?.package
    if (!pkg || !packages.has(pkg)) return []
    const settings = foldSettings(entries, id, undefined)
    const baseURL = typeof settings?.baseURL === "string" ? settings.baseURL.replace(/\/+$/, "") : ""
    if (!URL.canParse(baseURL) || !/^https?:$/.test(new URL(baseURL).protocol)) return []
    const aliases = new Map<string, string[]>()
    for (const [key, model] of declared.flatMap((item) => Object.entries(item.models ?? {})))
      if (model.modelID && model.modelID !== key)
        aliases.set(model.modelID, [...(aliases.get(model.modelID) ?? []), key])
    const name = declared.findLast((item) => typeof item.name === "string" && item.name !== "")?.name
    return [
      {
        id,
        ...(name ? { name } : {}),
        baseURL,
        apiKey: typeof settings?.apiKey === "string" && settings.apiKey ? settings.apiKey : undefined,
        apiKeyHeader:
          typeof settings?.apiKeyHeader === "string" && settings.apiKeyHeader ? settings.apiKeyHeader : undefined,
        env: declared.findLast((item) => item.env !== undefined)?.env ?? [],
        aliases,
      },
    ]
  })
}

/** The chat models in an OpenAI-style `GET /models` answer, with what the server says about them. */
export function parse(body: unknown): readonly Discovered[] {
  const data = record(body)?.data
  if (!Array.isArray(data)) return []
  return data
    .flatMap((value) => {
      const item = record(value)
      if (!item || typeof item.id !== "string" || !item.id || notChat.test(item.id)) return []
      if (typeof item.type === "string" && /embed|rerank/i.test(item.type)) return []
      const context = [
        item.max_model_len,
        item.context_length,
        item.max_context_length,
        item.context_window,
        item.max_input_tokens,
        record(item.meta)?.n_ctx_train,
      ].find((value): value is number => Number.isInteger(value) && Number(value) > 0)
      const modalities = [
        item.input_modalities,
        record(item.architecture)?.input_modalities,
        record(item.modalities)?.input,
      ].flatMap((value) => (Array.isArray(value) ? value : []))
      const vision =
        record(item.capabilities)?.vision === true || modalities.includes("image") || visionName.test(item.id)
      return [
        { id: item.id, ...(typeof item.name === "string" && item.name ? { name: item.name } : {}), context, vision },
      ]
    })
    .toSorted((a, b) => a.id.localeCompare(b.id))
}

/**
 * Whether the bundled model catalog says each model reads images, by `catalogKey`. A model listed by several catalog
 * providers counts as reading images when most of the entries say so, since some hosts serve a vision model text-only.
 */
export function catalogVision(records: readonly { readonly models: ReadonlyMap<string, Model.Info> }[]) {
  const votes = new Map<string, { image: number; total: number }>()
  for (const record of records)
    for (const model of record.models.values()) {
      if (model.capabilities.input.length === 0) continue
      const key = catalogKey(String(model.modelID ?? model.id))
      const vote = votes.get(key) ?? { image: 0, total: 0 }
      vote.total++
      if (model.capabilities.input.some((input) => input.startsWith("image"))) vote.image++
      votes.set(key, vote)
    }
  return new Map([...votes].map(([key, vote]) => [key, vote.image * 2 > vote.total] as const))
}

/**
 * A model ID as the catalog would list it: lower case, without an `org/` prefix, and without the quantization or
 * format suffixes servers add (`-FP8`, `-AWQ`, `-GPTQ-Int4`, `-GGUF`, ...).
 */
export function catalogKey(id: string) {
  let key = id.toLowerCase()
  key = key.slice(key.lastIndexOf("/") + 1)
  let previous
  do {
    previous = key
    key = key.replace(/[-_.](fp8|fp16|bf16|nvfp4|mxfp4|awq|gguf|mlx|int4|int8|w4a16|w8a8|gptq|dynamic|quantized)$/, "")
  } while (key !== previous)
  return key
}

function record(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

// Maps don't serialize; compare them by their entries.
function replacer(_key: string, value: unknown) {
  return value instanceof Map ? [...value] : value
}
