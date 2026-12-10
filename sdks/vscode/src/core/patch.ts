import { applyPatch, parsePatch, reversePatch } from "diff"

/**
 * The file as it was before a session's changes, rebuilt from its current text and the unified patch the server
 * reports, so VS Code's diff editor can show both sides. Undefined when the file has changed since in a way the patch
 * no longer fits.
 */
export function original(current: string, patch: string): string | undefined {
  const [parsed] = parsePatch(patch)
  if (!parsed) return current
  const before = applyPatch(current, reversePatch(parsed), { fuzzFactor: 2 })
  return before === false ? undefined : before
}

/** The file after a change that is not applied yet, for previewing an edit before approving it. */
export function proposed(current: string, patch: string): string | undefined {
  const [parsed] = parsePatch(patch)
  if (!parsed) return current
  const after = applyPatch(current, parsed, { fuzzFactor: 2 })
  return after === false ? undefined : after
}
