import { EndpointDiscovery } from "@opencode/core/plugin/provider/endpoints"
import { Document, Info } from "@opencode/schema/config"
import { describe, expect, test } from "bun:test"
import { Schema } from "effect"

const decode = Schema.decodeUnknownSync(Info)
const compatible = "@opencode/ai/providers/openai-compatible"

function document(providers: Record<string, unknown>) {
  return new Document({ type: "document", info: decode({ providers }) })
}

describe("parse", () => {
  test("keeps chat models with what the server reports, and drops embeddings and rerankers", () => {
    expect(
      EndpointDiscovery.parse({
        object: "list",
        data: [
          { id: "Qwen3.5-122B-A10B", object: "model", owned_by: "vllm", max_model_len: 131072 },
          { id: "Qwen2.5-VL-72B-Instruct", max_model_len: 32768 },
          { id: "llama-server-model", meta: { n_ctx_train: 8192 } },
          {
            id: "gateway-model",
            name: "Gateway Model",
            context_length: 65536,
            architecture: { input_modalities: ["text", "image"] },
          },
          { id: "bge-m3-embedding" },
          { id: "bge-reranker-v2" },
          { id: "custom", type: "embeddings" },
          { object: "model" },
        ],
      }),
    ).toEqual([
      { id: "gateway-model", name: "Gateway Model", context: 65536, vision: true },
      { id: "llama-server-model", context: 8192, vision: false },
      { id: "Qwen2.5-VL-72B-Instruct", context: 32768, vision: true },
      { id: "Qwen3.5-122B-A10B", context: 131072, vision: false },
    ])
  })

  test("returns nothing for answers that are not a model list", () => {
    for (const body of [{}, { data: "x" }, null, "text", []]) expect(EndpointDiscovery.parse(body)).toEqual([])
  })
})

describe("endpoints", () => {
  test("lists OpenAI-compatible providers with a base URL", () => {
    const [endpoint, ...rest] = EndpointDiscovery.endpoints([
      document({
        "company-llm": {
          package: compatible,
          env: ["COMPANY_LLM_API_KEY"],
          settings: { baseURL: "http://10.0.0.21:8000/v1/" },
          models: { coder: { modelID: "Qwen3.5-122B-A10B" }, "Qwen3-8B": {} },
        },
        "company-nourl": { package: compatible },
        anthropic: { settings: { baseURL: "https://proxy.example/anthropic" } },
      }),
    ])
    expect(rest).toEqual([])
    expect(endpoint?.id).toBe("company-llm")
    expect(endpoint?.baseURL).toBe("http://10.0.0.21:8000/v1")
    expect(endpoint?.env).toEqual(["COMPANY_LLM_API_KEY"])
    expect([...(endpoint?.aliases ?? [])]).toEqual([["Qwen3.5-122B-A10B", ["coder"]]])
  })

  test("merges a project document over the global one", () => {
    const [endpoint] = EndpointDiscovery.endpoints([
      document({ "company-llm": { package: compatible, settings: { baseURL: "http://10.0.0.21:8000/v1" } } }),
      document({ "company-llm": { settings: { baseURL: "http://10.0.0.99:8000/v1", apiKey: "k" } } }),
    ])
    expect(endpoint?.baseURL).toBe("http://10.0.0.99:8000/v1")
    expect(endpoint?.apiKey).toBe("k")
  })

  test("reads the header a gateway takes the key in", () => {
    const [endpoint] = EndpointDiscovery.endpoints([
      document({
        "company-gw": {
          package: compatible,
          settings: { baseURL: "https://gw.example/v1", apiKeyHeader: "api-key" },
        },
      }),
    ])
    expect(endpoint?.apiKeyHeader).toBe("api-key")
  })
})

describe("vision from the catalog", () => {
  test("matches server model IDs to catalog entries without org prefix or quantization suffix", () => {
    expect(EndpointDiscovery.catalogKey("Qwen/Qwen3.5-122B-A10B-FP8")).toBe("qwen3.5-122b-a10b")
    expect(EndpointDiscovery.catalogKey("Qwen3-VL-32B-Instruct-AWQ")).toBe("qwen3-vl-32b-instruct")
    expect(EndpointDiscovery.catalogKey("some-model-GPTQ-Int4")).toBe("some-model")
    expect(EndpointDiscovery.catalogKey("plain")).toBe("plain")
  })

  test("counts a model as reading images when most catalog entries say so", () => {
    const model = (id: string, input: string[]) => ({ modelID: id, id, capabilities: { input } })
    const records = [
      { models: new Map([["a", model("qwen/qwen3.5-122b-a10b", ["text", "image/png"])]]) },
      { models: new Map([["b", model("qwen3.5-122b-a10b", ["text", "image/jpeg"])]]) },
      { models: new Map([["c", model("qwen/qwen3.5-122b-a10b", ["text"])]]) },
      { models: new Map([["d", model("text-only-1", ["text"])]]) },
    ] as unknown as Parameters<typeof EndpointDiscovery.catalogVision>[0]
    const votes = EndpointDiscovery.catalogVision(records)
    expect(votes.get("qwen3.5-122b-a10b")).toBe(true)
    expect(votes.get("text-only-1")).toBe(false)
    expect(votes.get("unknown")).toBeUndefined()
  })

  test("keeps the provider's configured name, which can mark a vision endpoint", () => {
    const [endpoint] = EndpointDiscovery.endpoints([
      document({
        "company-images": { name: "Vision", package: compatible, settings: { baseURL: "http://10.0.0.22:8000/v1" } },
      }),
    ])
    expect(endpoint?.name).toBe("Vision")
  })
})
