import os from "os"
import path from "path"
import { Brand } from "./brand.js"

const home = os.homedir()
const data = process.env.XDG_DATA_HOME || (home ? path.join(home, ".local", "share") : undefined)
const cache = process.env.XDG_CACHE_HOME || (home ? path.join(home, ".cache") : undefined)
const config = process.env.XDG_CONFIG_HOME || (home ? path.join(home, ".config") : undefined)
const state = process.env.XDG_STATE_HOME || (home ? path.join(home, ".local", "state") : undefined)

/**
 * The XDG base directories that root opencode's global paths. With `legacy`, each one stays on the old folder while
 * only the old folder exists (RockyCode reads `~/.config/opencode` until `~/.config/rockycode` is created).
 */
export function roots(app: string, legacy?: string) {
  const at = (base: string) =>
    legacy ? Brand.pick(path.join(base, app), path.join(base, legacy)) : path.join(base, app)
  return {
    data: at(data!),
    cache: at(cache!),
    config: at(config!),
    state: at(state!),
    tmp: path.join(os.tmpdir(), app),
  }
}
