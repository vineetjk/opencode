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

/** The configured program, else the one the Windows installer puts in %LOCALAPPDATA%, else `opencode` on PATH. */
export function resolveExecutable(configured: string) {
  if (configured.trim()) return configured.trim()
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const installed = path.join(process.env.LOCALAPPDATA, "Programs", "opencode", "opencode.exe")
    if (existsSync(installed)) return installed
  }
  return "opencode"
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
              ? `Could not find the OpenCode program (${executable}). Install it, or set "rockycoder.executable" in Settings.`
              : `${executable} ${args.join(" ")} failed: ${(stderr || error.message).trim()}`,
          ),
        )
      },
    )
  })
}
