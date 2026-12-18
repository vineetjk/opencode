// RockyCode is this private build's name. The names users see (command, folders, config files, environment
// variables) come from here; internal package names stay upstream's so upstream merges stay small. Upstream's
// `opencode` names are still read, so setups from earlier builds keep working.
import { existsSync } from "fs"
import path from "path"

/** The product name shown to people. */
export const name = "RockyCode"
/** The command people run. */
export const command = "rockycode"
/** Stem of the config, data, state and cache folders, the config file and the project folder. */
export const folder = "rockycode"
/** Upstream's stem, still read as a fallback. */
export const legacy = "opencode"

/** Config file names in load order: later files in the same folder override earlier ones. */
export const configFiles = [`${legacy}.json`, `${legacy}.jsonc`, `${folder}.json`, `${folder}.jsonc`]
/** Project folders in load order (`.rockycode` overrides `.opencode` in the same folder). */
export const projectFolders = [`.${legacy}`, `.${folder}`]

/** The new folder, or the old one while only the old one exists. */
export function pick(current: string, old: string) {
  if (existsSync(current) || !existsSync(old)) return current
  return old
}

/** Prefix of the environment variables people set. */
export const envPrefix = "ROCKYCODE_"
const upstreamPrefix = "OPENCODE_"

/**
 * Copies each `ROCKYCODE_X` to `OPENCODE_X`, the name the code reads. When both are set, `ROCKYCODE_X` wins.
 * Runs before any other module, so values read at import time see it too.
 */
export function aliasEnv(env: NodeJS.ProcessEnv = process.env) {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || key.length <= envPrefix.length) continue
    if (key.slice(0, envPrefix.length).toUpperCase() !== envPrefix) continue
    env[upstreamPrefix + key.slice(envPrefix.length)] = value
  }
}

/** Names an `OPENCODE_X` variable as people should set it (`ROCKYCODE_X`). */
export function env(upstreamName: string) {
  return upstreamName.startsWith(upstreamPrefix) ? envPrefix + upstreamName.slice(upstreamPrefix.length) : upstreamName
}

/**
 * The system (administrator) config folders for a platform, new name first: `/etc/rockycode` then `/etc/opencode`,
 * and so on. Both are read when both exist.
 */
export function systemDirectories(platform: NodeJS.Platform = process.platform, windowsRoot = "C:\\") {
  const at = (stem: string) => {
    if (platform === "darwin") return path.posix.join("/Library/Application Support", stem)
    if (platform === "win32") return path.win32.join(windowsRoot, "ProgramData", stem)
    return path.posix.join("/etc", stem)
  }
  return { current: at(folder), legacy: at(legacy) }
}

export * as Brand from "./brand.js"
