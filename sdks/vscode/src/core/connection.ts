import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import { OpenCode, type OpenCodeClient } from "../../../../packages/client/src/promise/index"

export type Connection = {
  readonly client: OpenCodeClient
  readonly url: string
  readonly executable: string
}

/**
 * Starts the OpenCode background service if needed and connects to it, asking the `opencode` program for the service's
 * address and password the same way OpenCode's own tools do. The TUI, `opencode run` and this extension then share one
 * service, so sessions started in one show up in the others.
 */
export async function connect(configured: string): Promise<Connection> {
  const executable = resolveExecutable(configured)
  await run(executable, ["service", "start"], 60_000)
  const url = (await run(executable, ["service", "status"])).trim()
  if (!/^https?:\/\//.test(url)) throw new Error(`The background service did not start (status: ${url || "unknown"}).`)
  const password = (await run(executable, ["service", "get", "password"]).catch(() => "")).trim()
  const client = OpenCode.make({
    baseUrl: url,
    headers: password ? { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` } : {},
  })
  await client.server.info({ signal: AbortSignal.timeout(10_000) })
  return { client, url, executable }
}

/**
 * The configured program, else RockyCode where its installers put it (the MSI in %LOCALAPPDATA%, the .deb on PATH), else
 * an older install still named `opencode`.
 */
export function resolveExecutable(configured: string) {
  if (configured.trim()) return configured.trim()
  const programs = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs") : undefined
  const candidates = [
    ...(process.platform === "win32" && programs ? [path.join(programs, "rockycode", "rockycode.exe")] : []),
    onPath("rockycode"),
    ...(process.platform === "win32" && programs ? [path.join(programs, "opencode", "opencode.exe")] : []),
    onPath("opencode"),
  ]
  return candidates.find((item): item is string => item !== undefined && existsSync(item)) ?? "rockycode"
}

/** A program's full path when it is on PATH. */
function onPath(name: string) {
  const extensions = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD").split(";") : [""]
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .flatMap((directory) => extensions.map((extension) => path.join(directory, name + extension.toLowerCase())))
    .find((file) => existsSync(file))
}

function run(executable: string, args: readonly string[], timeout = 20_000) {
  return new Promise<string>((resolve, reject) => {
    execFile(
      executable,
      [...args],
      { timeout, windowsHide: true, env: { ...process.env, OPENCODE_CALLER: "vscode" } },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        const missing = (error as NodeJS.ErrnoException).code === "ENOENT"
        reject(
          new Error(
            missing
              ? `Could not find the RockyCode program (${executable}). Install it, or set "rockycode.executable" in Settings.`
              : `${executable} ${args.join(" ")} failed: ${(stderr || error.message).trim()}`,
          ),
        )
      },
    )
  })
}
