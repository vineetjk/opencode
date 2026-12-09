export * as Egress from "./egress.js"

import net from "node:net"

/**
 * Outbound network guard for private deployments: once installed, every HTTP, WebSocket and TCP connection this
 * process opens must go to the machine itself, a private network address, an internal-only DNS suffix, or a host
 * listed in `OPENCODE_EGRESS_ALLOW`. Anything else fails before a byte is sent.
 *
 * Hosts are matched by name or IP literal, never by DNS resolution, so the decision does not depend on what a resolver
 * answers and the allowlist reads the same in an audit as it does at runtime. Allowing a host from a provider's
 * `baseURL` automatically would let a repository's `opencode.json` open a route out, so only the environment can.
 *
 * Covers `fetch`, `WebSocket` and `node:net` sockets, which `node:http`, `node:https` and `node:tls` use in Bun and
 * Node. Child processes (shell commands, language servers, stdio MCP servers) have their own network stack; contain
 * them with a firewall or egress proxy.
 */

export const variable = "OPENCODE_EGRESS_ALLOW"

const installed = Symbol.for("opencode.egress.installed")

// DNS names that cannot resolve on the public internet (RFC 6761, RFC 6762, RFC 8375, ICANN's reserved `.internal`).
const internalSuffixes = [".localhost", ".local", ".internal", ".lan", ".home.arpa"]

export class BlockedError extends Error {
  readonly code = "EGRESS_BLOCKED"
  constructor(
    readonly host: string,
    readonly via: string,
  ) {
    super(
      `Blocked outbound ${via} connection to ${host}: this build only reaches private networks. Add the host to ${variable} to allow it.`,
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

/** Installs the guard on this process once; later calls do nothing. Returns a function that removes it. */
export function install(allow: readonly string[] = patterns()) {
  const scope = globalThis as typeof globalThis & { [installed]?: true }
  if (scope[installed]) return () => {}
  scope[installed] = true

  const fetch = globalThis.fetch
  const WebSocket = globalThis.WebSocket
  const connect = net.Socket.prototype.connect
  globalThis.fetch = Object.assign((input: Request | string | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (network(url.protocol) && !allowed(url.hostname, allow))
      return Promise.reject(new BlockedError(url.hostname, "fetch"))
    return fetch(input, init)
  }, fetch)

  if (typeof WebSocket === "function") {
    globalThis.WebSocket = new Proxy(WebSocket, {
      construct(target, args) {
        const url = new URL(String(args[0]))
        if (!allowed(url.hostname, allow)) throw new BlockedError(url.hostname, "WebSocket")
        return new target(...(args as ConstructorParameters<typeof WebSocket>))
      },
    })
  }

  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const host = target(args)
    if (allowed(host, allow)) return connect.apply(this, args as Parameters<typeof connect>)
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
