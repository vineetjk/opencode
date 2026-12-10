export * as SessionImageDescription from "./image-description.js"

import { createHash } from "node:crypto"
import { AI, Media, Message, TextPart, type LLMRequest } from "@opencode/ai/effect"
import type { Agent } from "@opencode/schema/agent"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { aiClient } from "../effect/app-node-platform.js"
import { Config } from "../config.js"
import type { Document } from "@opencode/schema/config"
import { Model } from "../model.js"
import { ModelRetry } from "../model-retry.js"
import { SessionContext } from "./context.js"
import { SessionModelRequest } from "./model-request.js"
import type { SessionRunnerModel } from "./runner/model.js"
import type { SessionSchema } from "./schema.js"

/**
 * Lets a chat model that can't read images work with them: before each request, every image it would be sent is
 * described by a model that can, and the description goes in the image's place. Descriptions are kept for the life of
 * the process, so each image is described once even though every step rebuilds the request from history.
 */
export interface Interface {
  readonly apply: <M extends LLMRequest["messages"][number]>(input: {
    readonly session: SessionSchema.Info
    readonly agent: Agent.ID
    readonly model: SessionRunnerModel.Resolved
    readonly messages: ReadonlyArray<M>
  }) => Effect.Effect<ReadonlyArray<M>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionImageDescription") {}

const PROMPT = [
  "Describe this image for a coding assistant that cannot see it.",
  "Transcribe all visible text exactly: error messages, code, logs, terminal output, labels, values and units.",
  "Then describe what the image shows: the application or screen, its layout and controls, and any charts,",
  "waveforms, diagrams, tables or schematics, with the values you can read.",
  "Be factual and specific; do not guess at what you cannot read. Answer with the description only.",
].join(" ")

const MAX_CACHED = 256
const CONCURRENCY = 2
/** How long a model that failed to describe an image is skipped. */
const RETRY_AFTER = 5 * 60_000

type Image = { readonly key: string; readonly mime: string; readonly name: string | undefined; readonly data: string }

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const llm = yield* AI.Service
    const context = yield* SessionContext.Service
    const models = yield* Model.Service
    const config = Option.getOrUndefined(yield* Effect.serviceOption(Config.Service))
    /** Descriptions by image hash, with the model that wrote them. */
    const cache = new Map<string, { readonly model: string; readonly text: string }>()

    const setting = Effect.fn("SessionImageDescription.setting")(function* () {
      if (!config) return undefined
      const entries = yield* config.entries()
      return entries.findLast(
        (entry): entry is Document =>
          entry.type === "document" && entry.info.experimental?.image_describe !== undefined,
      )?.info.experimental?.image_describe
    })

    /** Models that failed recently, by key, with when: they are skipped for a while instead of failing every step. */
    const failed = new Map<string, number>()

    /**
     * The models that may describe images, best first: the configured one alone, else every available model that reads
     * images, from the chat model's own provider first, then the company's endpoints (`rockycode setup` names them
     * `company-...`), then the rest.
     */
    const describers = Effect.fn("SessionImageDescription.describers")(function* (current: Model.Ref) {
      const value = yield* setting()
      if (value === false) return []
      const available = yield* models.available()
      const configured = typeof value === "object" ? value.model : undefined
      if (configured)
        return available.filter((model) => model.providerID === configured.providerID && model.id === configured.model)
      const rank = (model: Model.Info) =>
        model.providerID === current.providerID ? 0 : String(model.providerID).startsWith("company-") ? 1 : 2
      return available
        .filter(
          (model) =>
            model.capabilities.input.includes("image") &&
            !(model.providerID === current.providerID && model.id === current.id),
        )
        .toSorted((a, b) => rank(a) - rank(b))
    })

    const describe = Effect.fn("SessionImageDescription.describe")(function* (
      session: SessionSchema.Info,
      agent: Agent.ID,
      vision: Model.Info,
      image: Image,
    ) {
      const resolved = yield* context.resolveModel(
        { ...session, model: { providerID: vision.providerID, id: vision.id } },
        { kind: "generate", agent },
      )
      const prepared = yield* context.request.generate({
        session,
        agent,
        model: resolved,
        system: [],
        messages: [
          Message.user([
            TextPart.make(PROMPT),
            { type: "media", media: Media.base64(image.data, image.mime), filename: image.name },
          ]),
        ],
      })
      const response = yield* llm.generate(prepared.request, prepared.options).pipe(ModelRetry.retryOneShot)
      return Message.text(response.message).trim()
    })

    const apply: Interface["apply"] = Effect.fn("SessionImageDescription.apply")(function* (input) {
      if (input.model.capabilities.input.includes("image")) return input.messages
      const images = new Map<string, Image>()
      SessionModelRequest.replaceMedia(input.messages, (media) => {
        if (!media.mime.startsWith("image/") || media.inline === undefined) return undefined
        const data =
          media.inline.kind === "base64" ? media.inline.data : Buffer.from(media.inline.data).toString("base64")
        const key = createHash("sha256").update(data).digest("hex")
        if (!images.has(key)) images.set(key, { key, mime: media.mime, name: media.name, data })
        return undefined
      })
      if (images.size === 0) return input.messages
      const candidates = yield* describers(input.model.ref)
      if (candidates.length === 0) return input.messages

      // Tries the models in order until one describes the image. A failure leaves the image as it is, and the request
      // then notes that the chat model can't read it.
      const tryModels = (image: Image) =>
        Effect.gen(function* () {
          for (const vision of candidates) {
            const label = `${vision.providerID}/${vision.id}`
            const since = failed.get(label)
            if (since !== undefined && (yield* Clock.currentTimeMillis) - since < RETRY_AFTER) continue
            const text = yield* describe(input.session, input.agent, vision, image).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("could not describe an image", { model: label, cause }).pipe(
                  Effect.andThen(Clock.currentTimeMillis),
                  Effect.map((now) => void failed.set(label, now)),
                  Effect.as(""),
                ),
              ),
            )
            if (!text) continue
            failed.delete(label)
            if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!)
            cache.set(image.key, { model: label, text })
            return
          }
        })
      yield* Effect.forEach(
        [...images.values()].filter((image) => !cache.has(image.key)),
        tryModels,
        { concurrency: CONCURRENCY, discard: true },
      )

      return SessionModelRequest.replaceMedia(input.messages, (media) => {
        if (!media.mime.startsWith("image/") || media.inline === undefined) return undefined
        const data =
          media.inline.kind === "base64" ? media.inline.data : Buffer.from(media.inline.data).toString("base64")
        const described = cache.get(createHash("sha256").update(data).digest("hex"))
        if (described === undefined) return undefined
        const name = media.name ? `"${media.name}"` : "an image"
        return `[The user shared ${name}. You can't see images, so ${described.model} described it:]\n${described.text}`
      }) as ReadonlyArray<(typeof input.messages)[number]>
    })

    return Service.of({ apply })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [aiClient, SessionContext.node, Model.node, Config.node],
})
