import type { OpenCodeClient } from "../../../../packages/client/src/promise/index"

/** How much an agent may do. The extension writes the matching permission rules, never the model. */
export type Access = "read-only" | "edit" | "full"

export type Draft = {
  readonly name: string
  readonly description: string
  readonly access: Access
  readonly instructions: string
}

const prompt = (task: string) => `You design specialised AI coding agents. Write one agent for this task:

"""
${task}
"""

Answer with a single JSON object and nothing else:
{
  "name": "kebab-case name, 2 to 4 words, e.g. modbus-reviewer",
  "description": "One sentence saying when to use this agent. The main agent reads it to decide when to delegate.",
  "access": "read-only" if it only needs to read and report (reviews, explanations, audits); "edit" if it changes files but should ask before running commands; "full" if it must build, test or run commands freely,
  "instructions": "The agent's system prompt in Markdown: its role, how to approach the task step by step, what to check, what to avoid, and the format of its final answer. 150 to 400 words. Address the agent as 'you'."
}`

/** Asks the session's model to draft an agent for a task. */
export async function draft(
  client: OpenCodeClient,
  task: string,
  model?: { readonly id: string; readonly providerID: string },
): Promise<Draft> {
  const response = await client.experimental.generate.text({ prompt: prompt(task), ...(model ? { model } : {}) })
  return parseDraft(response.text)
}

/** Reads the model's JSON answer, tolerating code fences and text around it. */
export function parseDraft(text: string): Draft {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start === -1 || end <= start)
    throw new Error("The model did not answer with an agent definition. Try again or reword the task.")
  const value: unknown = JSON.parse(text.slice(start, end + 1))
  const record = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}
  const name = slug(typeof record.name === "string" ? record.name : "")
  const instructions = typeof record.instructions === "string" ? record.instructions.trim() : ""
  if (!name || !instructions)
    throw new Error("The model's agent definition is missing a name or instructions. Try again.")
  const access = record.access === "edit" || record.access === "full" ? record.access : "read-only"
  const description =
    typeof record.description === "string" && record.description.trim()
      ? record.description.trim()
      : `Agent for: ${name}`
  return { name, description: oneLine(description), access, instructions }
}

/** The agent file: frontmatter OpenCode reads, then the instructions as the system prompt. */
export function render(draft: Draft) {
  return [
    "---",
    `description: ${yamlString(draft.description)}`,
    // Usable from the agent picker and by the main agent as a subagent.
    "mode: all",
    ...permissions(draft.access),
    "---",
    "",
    draft.instructions,
    "",
  ].join("\n")
}

function permissions(access: Access) {
  if (access === "full") return []
  const rules =
    access === "read-only"
      ? [
          ["edit", "*", "deny"],
          ["shell", "*", "deny"],
        ]
      : [["shell", "*", "ask"]]
  return [
    "permissions:",
    ...rules.flatMap(([action, resource, effect]) => [
      `  - action: ${action}`,
      `    resource: "${resource}"`,
      `    effect: ${effect}`,
    ]),
  ]
}

export function slug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
}

function oneLine(value: string) {
  return value.replace(/\s+/g, " ").trim()
}

function yamlString(value: string) {
  return JSON.stringify(value)
}
