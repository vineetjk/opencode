export * as WebSearchSearxng from "./searxng.js"

import { define } from "@opencode/plugin/effect/plugin"
import type { Entry } from "@opencode/schema/config"
import { Egress } from "@opencode/util/egress"
import { Effect, Schema, type Scope } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { App } from "../../app.js"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { WebSearch } from "../../websearch.js"
import { WebSearchMcp } from "./mcp.js"

export const id = WebSearch.ID.make("searxng")
export const MAX_RESULTS = 8

const SearchResponse = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      url: Schema.String,
      title: Schema.optional(Schema.NullOr(Schema.String)),
      content: Schema.optional(Schema.NullOr(Schema.String)),
      publishedDate: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
})

/**
 * Web mode settings. Each field comes from the highest config layer that sets it, so a project can switch web mode on
 * while the SearXNG address stays in user config, and managed config, which loads last, has the final word.
 */
export function settings(entries: readonly Entry[]) {
  const layers = entries.flatMap((entry) => (entry.type === "document" && entry.info.web ? [entry.info.web] : []))
  return {
    enabled: layers.findLast((web) => web.enabled !== undefined)?.enabled === true,
    searxng: layers.findLast((web) => web.searxng !== undefined)?.searxng,
  }
}

/** SearXNG's JSON search address for a query, under the instance's base URL. */
export function searchURL(base: string, query: string) {
  const url = new URL("search", base.endsWith("/") ? base : `${base}/`)
  url.searchParams.set("q", query)
  url.searchParams.set("format", "json")
  return url.href
}

/**
 * Opt-in web mode. While `web.enabled` is true it makes SearXNG the only web search provider, which makes the
 * websearch tool available, and lets the network guard reach the sites in `web-allow.txt`. While it is off no web
 * search provider is listed, so the websearch tool stays hidden, even for a provider another plugin offers.
 */
export const Plugin = define<HttpClient.HttpClient | Config.Service | WebSearch.Service | Scope.Scope>({
  id: "opencode.web",
  effect: Effect.fn("WebMode")(function* (ctx) {
    const http = HttpClient.withScope(HttpClient.filterStatusOk(yield* HttpClient.HttpClient))
    const config = yield* Config.Service
    const websearch = yield* WebSearch.Service
    // One holder per open project: the guard keeps the web sites reachable while any project has web mode on.
    const project = {}
    yield* Effect.addFinalizer(() => Effect.sync(() => Egress.web(project, false)))
    const guard = config.entries().pipe(Effect.map((entries) => Egress.web(project, settings(entries).enabled)))
    const loaded = yield* ConfigEntryObserver.observe(
      config,
      ctx.event,
      guard.pipe(Effect.andThen(websearch.reload())),
      settings,
    )
    yield* guard
    yield* websearch.transform((editor) => {
      const web = settings(loaded.entries)
      // Searches leave the network only through the user's own SearXNG.
      editor.list().forEach((provider) => editor.remove(provider.id))
      if (!web.enabled || !web.searxng) return
      const base = web.searxng
      editor.add({
        id,
        name: "SearXNG",
        execute: (input) =>
          http
            .execute(
              HttpClientRequest.get(searchURL(base, input.query)).pipe(
                HttpClientRequest.setHeaders({ Accept: "application/json", "User-Agent": App.useragent(ctx.app) }),
              ),
            )
            .pipe(
              Effect.flatMap(HttpClientResponse.schemaBodyJson(SearchResponse)),
              WebSearchMcp.withTimeout("SearXNG web search"),
              Effect.map((response) =>
                response.results.slice(0, MAX_RESULTS).map((item) => {
                  const published = item.publishedDate ? Date.parse(item.publishedDate) : Number.NaN
                  return {
                    url: item.url,
                    ...(item.title ? { title: item.title } : {}),
                    ...(item.content ? { content: item.content } : {}),
                    time: Number.isFinite(published) ? { published } : {},
                  }
                }),
              ),
            ),
      })
      // Turning web mode on is the user's choice of SearXNG, so searches skip the provider question. An explicit
      // `websearch` setting still decides, since its observer runs after this one.
      if (editor.default.get() === undefined) editor.default.set(id)
    })
  }),
})
