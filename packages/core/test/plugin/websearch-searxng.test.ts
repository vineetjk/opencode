import { describe, expect, test } from "bun:test"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { WebSearchSearxng } from "@opencode/core/plugin/websearch/searxng"
import { WebSearch } from "@opencode/core/websearch"
import { Document, Event, Info } from "@opencode/schema/config"
import { ConfigWeb } from "@opencode/schema/config/web"
import { Egress } from "@opencode/util/egress"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { testEffect } from "../lib/effect"
import { waitUntil } from "../lib/eventually"
import { PluginTestLayer } from "./fixture"

const requests: string[] = []
const http = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.sync(() => {
      requests.push(request.url)
      return HttpClientResponse.fromWeb(
        request,
        Response.json({
          results: [
            {
              url: "https://effect.website/docs/schema",
              title: "Schema",
              content: "Effect Schema docs",
              publishedDate: "2026-07-25T00:00:00Z",
              engine: "duckduckgo",
            },
            { url: "https://example.com/plain", title: null, content: null, publishedDate: null },
          ],
        }),
      )
    }),
  ),
)

const it = testEffect(PluginTestLayer)

describe("WebSearchSearxng.settings", () => {
  test("is off without config", () => {
    expect(WebSearchSearxng.settings([])).toEqual({ enabled: false, searxng: undefined })
  })

  test("takes each field from the highest layer that sets it", () => {
    const user = web({ enabled: true, searxng: "http://searxng.internal:8080" })
    expect(WebSearchSearxng.settings([user, web({ enabled: false })])).toEqual({
      enabled: false,
      searxng: "http://searxng.internal:8080",
    })
    expect(WebSearchSearxng.settings([web({ searxng: "http://search.lan" }), web({ enabled: true })])).toEqual({
      enabled: true,
      searxng: "http://search.lan",
    })
  })
})

describe("WebSearchSearxng.searchURL", () => {
  test("asks for JSON under the instance's base path", () => {
    expect(WebSearchSearxng.searchURL("http://10.0.0.5:8080", "effect schema")).toBe(
      "http://10.0.0.5:8080/search?q=effect+schema&format=json",
    )
    expect(WebSearchSearxng.searchURL("https://tools.corp.internal/searxng/", "a&b")).toBe(
      "https://tools.corp.internal/searxng/search?q=a%26b&format=json",
    )
  })
})

describe("WebSearchSearxng.Plugin", () => {
  it.live("offers only SearXNG while web mode is on, and no provider while it is off", () =>
    Effect.gen(function* () {
      requests.length = 0
      const websearch = yield* WebSearch.Service
      const bus = yield* Bus.Service
      const config = yield* Config.Test
      const plugins = yield* Plugin.Service
      yield* websearch.transform((editor) =>
        editor.add({ id: WebSearch.ID.make("hosted"), name: "Hosted", execute: () => Effect.succeed([]) }),
      )
      yield* WebSearchSearxng.Plugin.effect(yield* PluginHost.make(plugins, "test"))

      expect(yield* websearch.providers()).toEqual([])
      expect(yield* websearch.available()).toBe(false)
      expect(Egress.webOn()).toBe(false)

      yield* config.setEntries([web({ searxng: "http://searxng.internal:8080" }), web({ enabled: true })])
      yield* bus.publish(Event.Updated, {})
      yield* waitUntil(websearch.providers().pipe(Effect.map((providers) => providers.length === 1)))
      expect(yield* websearch.providers()).toEqual([{ id: WebSearchSearxng.id, name: "SearXNG" }])
      expect(Egress.webOn()).toBe(true)

      const response = yield* websearch.query({ query: "effect schema" })
      expect(requests).toEqual(["http://searxng.internal:8080/search?q=effect+schema&format=json"])
      expect(response.providerID).toBe(WebSearchSearxng.id)
      expect(response.results).toEqual([
        {
          url: "https://effect.website/docs/schema",
          title: "Schema",
          content: "Effect Schema docs",
          time: { published: Date.parse("2026-07-25T00:00:00Z") },
        },
        { url: "https://example.com/plain", time: {} },
      ])

      yield* config.setEntries([web({ searxng: "http://searxng.internal:8080", enabled: false })])
      yield* bus.publish(Event.Updated, {})
      yield* waitUntil(websearch.providers().pipe(Effect.map((providers) => providers.length === 0)))
      expect(Egress.webOn()).toBe(false)
    }).pipe(Effect.provide(Config.testLayer([])), Effect.provide(http)),
  )
})

function web(settings: ConstructorParameters<typeof ConfigWeb.Info>[0]): Document {
  return new Document({ type: "document", info: new Info({ web: new ConfigWeb.Info(settings) }) })
}
