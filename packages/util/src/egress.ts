export * as Egress from "./egress.js"

import { appendFileSync, mkdirSync, readFileSync, statSync } from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { Brand } from "./brand.js"

/**
 * Outbound network guard for private deployments: once installed, every HTTP, WebSocket and TCP connection this
 * process opens must go to the machine itself, a private network address, an internal-only DNS suffix, or a host
 * listed in `ROCKYCODE_EGRESS_ALLOW` (or `OPENCODE_EGRESS_ALLOW`). Anything else fails before a byte is sent.
 *
 * Hosts are matched by name or IP literal, never by DNS resolution, so the decision does not depend on what a resolver
 * answers and the allowlist reads the same in an audit as it does at runtime. Allowing a host from a provider's
 * `baseURL` automatically would let a repository's `rockycode.json` open a route out, so only the environment and the
 * allowlist files can: `egress-allow.txt` in the user's config directory (written by `rockycode setup`) and in the
 * system config directory (for administrators). The files are read again when a connection would be blocked, so a
 * host added while RockyCode runs takes effect without a restart.
 *
 * Covers `fetch`, `WebSocket` and `node:net` sockets, which `node:http`, `node:https` and `node:tls` use in Bun and
 * Node. Child processes (shell commands, language servers, stdio MCP servers) have their own network stack; contain
 * them with a firewall or egress proxy.
 *
 * Web mode adds a second list, the sites agents may read: `ROCKYCODE_WEB_ALLOW` (read as `OPENCODE_WEB_ALLOW`) and `web-allow.txt` beside the egress
 * allowlist files. Those hosts are reachable only while web mode is on in an open project, so with web mode off they
 * are blocked like any other public host.
 */

export const variable = "OPENCODE_EGRESS_ALLOW"
export const webVariable = "OPENCODE_WEB_ALLOW"

const installed = Symbol.for("opencode.egress.installed")
// Shared through the global object so every copy of this module sees the same projects.
const webHolders = Symbol.for("opencode.egress.web")

// DNS names that cannot resolve on the public internet (RFC 6761, RFC 6762, RFC 8375, ICANN's reserved `.internal`).
const internalSuffixes = [".localhost", ".local", ".internal", ".lan", ".home.arpa"]

export class BlockedError extends Error {
  readonly code = "EGRESS_BLOCKED"
  constructor(
    readonly host: string,
    readonly via: string,
  ) {
    super(
      `Blocked outbound ${via} connection to ${host}: this build only reaches private networks. To allow it, run rockycode setup, or add the host to ${userFile()}. For a site to read in web mode, add it to ${webUserFile()}.`,
    )
    this.name = "EgressBlockedError"
  }
}

/** `OPENCODE_EGRESS_ALLOW` as patterns: comma-separated hosts, `*.example.com` for subdomains, or `*` for any host. */
export function patterns(value = process.env[variable]) {
  return (value ?? "")
    .split(",")
    .map((item) => normalize(item))
    .filter(Boolean)
}

export function allowed(host: string, allow: readonly string[] = patterns()) {
  const name = normalize(host)
  // No host means a Unix socket, a named pipe, or Node's own default of localhost.
  if (!name || name === "localhost") return true
  if (internalSuffixes.some((suffix) => name.endsWith(suffix))) return true
  const version = net.isIP(name)
  if (version === 4) return privateV4(name)
  if (version === 6) return privateV6(name)
  return allow.some((pattern) => matches(name, pattern))
}

/** The allowlist file in the user's config directory, which `rockycode setup` adds hosts to. */
export function userFile() {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config")
  const config =
    process.env.OPENCODE_CONFIG_DIR ?? Brand.pick(path.join(base, Brand.folder), path.join(base, Brand.legacy))
  return path.join(config, "egress-allow.txt")
}

/** The allowlist files in the system config folders (`/etc/rockycode`, then the older `/etc/opencode`). */
export function systemFiles() {
  const root = process.platform === "win32" ? path.win32.parse(process.env.ProgramData || "C:\\ProgramData").root : "/"
  const { current, legacy } = Brand.systemDirectories(process.platform, root)
  return [legacy, current].map((directory) => path.join(directory, "egress-allow.txt"))
}

/** The user's list of sites agents may read in web mode. */
export function webUserFile() {
  return path.join(path.dirname(userFile()), "web-allow.txt")
}

/** The administrator's lists of sites agents may read in web mode, beside the system allowlist files. */
export function webSystemFiles() {
  return systemFiles().map((file) => path.join(path.dirname(file), "web-allow.txt"))
}

/**
 * Turns web mode on or off for one holder, such as an open project. The web sites are reachable while any holder has
 * it on.
 */
export function web(holder: object, on: boolean) {
  if (on) holders().add(holder)
  else holders().delete(holder)
}

/** Whether web mode is on for any holder. */
export function webOn() {
  return holders().size > 0
}

function holders() {
  const scope = globalThis as typeof globalThis & { [webHolders]?: Set<object> }
  return (scope[webHolders] ??= new Set())
}

/** Adds a host pattern to the user's allowlist file, creating it when needed. */
export function allowHost(host: string) {
  const file = userFile()
  mkdirSync(path.dirname(file), { recursive: true })
  const existing = readText(file)
  appendFileSync(file, `${existing && !existing.endsWith("\n") ? "\n" : ""}${normalize(host)}\n`)
}

/** Patterns from a file: one or more per line, comma-separated, with `#` starting a comment. */
export function readFile(file: string) {
  return readText(file)
    .split(/\r?\n/)
    .flatMap((line) => patterns(line.replace(/#.*$/, "")))
}

// A missing or unreadable allowlist file allows nothing extra.
function readText(file: string) {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return ""
  }
}

/**
 * Installs the guard on this process once; later calls do nothing. Returns a function that removes it. Without
 * `allow`, it allows what `OPENCODE_EGRESS_ALLOW` and the two allowlist files list.
 */
export function install(allow?: readonly string[]) {
  const scope = globalThis as typeof globalThis & { [installed]?: true }
  if (scope[installed]) return () => {}
  scope[installed] = true
  const check = allow ? (host: string) => allowed(host, allow) : configured()

  const fetch = globalThis.fetch
  const WebSocket = globalThis.WebSocket
  const connect = net.Socket.prototype.connect
  globalThis.fetch = Object.assign((input: Request | string | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (network(url.protocol) && !check(url.hostname)) return Promise.reject(new BlockedError(url.hostname, "fetch"))
    return fetch(input, init)
  }, fetch)

  if (typeof WebSocket === "function") {
    globalThis.WebSocket = new Proxy(WebSocket, {
      construct(target, args) {
        const url = new URL(String(args[0]))
        if (!check(url.hostname)) throw new BlockedError(url.hostname, "WebSocket")
        return new target(...(args as ConstructorParameters<typeof WebSocket>))
      },
    })
  }

  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const host = target(args)
    if (check(host)) return connect.apply(this, args as Parameters<typeof connect>)
    // `connect` reports failures as an `error` event after it returns, so a blocked socket does the same.
    process.nextTick(() => this.destroy(new BlockedError(host, "socket")))
    return this
  } as typeof connect

  return () => {
    globalThis.fetch = fetch
    globalThis.WebSocket = WebSocket
    net.Socket.prototype.connect = connect
    delete scope[installed]
  }
}

/**
 * Checks hosts against the environment and the allowlist files, and against the web sites while web mode is on,
 * reading the files again before blocking.
 */
function configured() {
  const environment = patterns()
  const webEnvironment = patterns(process.env[webVariable])
  const load = () => {
    const files = [...systemFiles(), userFile()]
    const webFiles = [...webSystemFiles(), webUserFile()]
    return {
      stamp: [...files, ...webFiles].map((file) => modified(file)).join(),
      allow: [...environment, ...files.flatMap((file) => readFile(file))],
      web: [...webEnvironment, ...webFiles.flatMap((file) => readFile(file))],
    }
  }
  const permits = (lists: ReturnType<typeof load>, host: string) =>
    allowed(host, lists.allow) || (webOn() && allowed(host, lists.web))
  const state = { current: load() }
  return (host: string) => {
    if (permits(state.current, host)) return true
    const next = load()
    if (next.stamp === state.current.stamp) return false
    state.current = next
    return permits(next, host)
  }
}

function modified(file: string) {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

function network(protocol: string) {
  return protocol === "http:" || protocol === "https:" || protocol === "ws:" || protocol === "wss:"
}

/** The host a `Socket#connect` call dials. Bun and Node pass `[options, callback]` as one array from `tls.connect`. */
function target(args: readonly unknown[]): string {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (typeof first === "object" && first !== null) {
    const options = first as { host?: unknown; hostname?: unknown; path?: unknown }
    if (typeof options.path === "string" && options.path) return ""
    const host = options.host ?? options.hostname
    return typeof host === "string" ? host : ""
  }
  // `connect(path)` is a Unix socket; `connect(port, host?)` dials `host` or localhost.
  if (typeof first === "string" && !/^\d+$/.test(first)) return ""
  const second = Array.isArray(args[0]) ? args[0][1] : args[1]
  return typeof second === "string" ? second : ""
}

function normalize(host: string) {
  return host
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1")
    .replace(/\.$/, "")
}

function matches(host: string, pattern: string) {
  if (pattern === "*") return true
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1)) || host === pattern.slice(2)
  return host === pattern
}

function privateV4(address: string) {
  const [a, b] = address.split(".").map(Number)
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    // Carrier-grade NAT space, which VPNs such as Tailscale use for private hosts.
    (a === 100 && b >= 64 && b <= 127)
  )
}

function privateV6(address: string) {
  if (address === "::1" || address === "::") return true
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return privateV4(mapped[1])
  // URL parsing rewrites `::ffff:10.0.0.1` as `::ffff:a00:1`.
  const hex = address.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  if (hex) {
    const [high, low] = [Number.parseInt(hex[1], 16), Number.parseInt(hex[2], 16)]
    return privateV4([high >> 8, high & 0xff, low >> 8, low & 0xff].join("."))
  }
  const head = Number.parseInt(address.split(":")[0] || "0", 16)
  // fc00::/7 unique local, fe80::/10 link-local.
  return (head & 0xfe00) === 0xfc00 || (head & 0xffc0) === 0xfe80
}
