import { afterAll, describe, expect, test } from "bun:test"
import http from "node:http"
import net from "node:net"
import { Egress } from "./egress.js"

describe("allowed", () => {
  test.each([
    "localhost",
    "127.0.0.1",
    "10.20.30.40",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.2",
    "169.254.0.1",
    "100.64.0.3",
    "::1",
    "[::1]",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:a00:1",
    "llm.internal",
    "gpu-box.local",
    "app.localhost",
    "",
  ])("reaches %p without configuration", (host) => {
    expect(Egress.allowed(host, [])).toBe(true)
  })

  test.each([
    "api.openai.com",
    "opencode.ai",
    "models.opencode.ai",
    "8.8.8.8",
    "172.32.0.1",
    "100.128.0.1",
    "2606:4700::1111",
    "::ffff:808:808",
    "internal.example.com",
  ])("blocks %p without configuration", (host) => {
    expect(Egress.allowed(host, [])).toBe(false)
  })

  test("reads exact hosts and subdomain wildcards from the allowlist", () => {
    const allow = Egress.patterns(" LLM.Corp.example , *.ai.corp.example ")
    expect(Egress.allowed("llm.corp.example", allow)).toBe(true)
    expect(Egress.allowed("vision.ai.corp.example", allow)).toBe(true)
    expect(Egress.allowed("ai.corp.example", allow)).toBe(true)
    expect(Egress.allowed("other.corp.example", allow)).toBe(false)
    expect(Egress.allowed("evilai.corp.example", allow)).toBe(false)
  })

  test("allows every host only when the allowlist says *", () => {
    expect(Egress.allowed("api.openai.com", Egress.patterns("*"))).toBe(true)
  })
})

describe("install", () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") })
  const restore = Egress.install(["allowed.test"])
  afterAll(() => {
    restore()
    server.stop(true)
  })

  test("lets fetch reach the machine itself", async () => {
    expect(await (await fetch(server.url)).text()).toBe("ok")
  })

  test("rejects fetch to a public host before connecting", async () => {
    await expect(fetch("https://api.openai.com/v1/models")).rejects.toBeInstanceOf(Egress.BlockedError)
  })

  test("rejects a public WebSocket", () => {
    expect(() => new WebSocket("wss://opencode.ai/socket")).toThrow(Egress.BlockedError)
  })

  test("fails a node:http request to a public host", async () => {
    const error = await new Promise<Error>((resolve) => http.get("http://8.8.8.8/").on("error", resolve))
    expect(error).toBeInstanceOf(Egress.BlockedError)
  })

  test("fails a raw socket to a public host and keeps local sockets working", async () => {
    const blocked = await new Promise<Error>((resolve) => net.connect(443, "1.1.1.1").on("error", resolve))
    expect(blocked).toBeInstanceOf(Egress.BlockedError)
    const local = net.connect(Number(server.port), "127.0.0.1")
    await new Promise((resolve) => local.once("connect", resolve))
    local.destroy()
  })
})
