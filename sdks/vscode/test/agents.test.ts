import { describe, expect, test } from "bun:test"
import { parseDraft, render } from "../src/core/agents"

describe("parseDraft", () => {
  test("reads JSON wrapped in prose and code fences", () => {
    const draft = parseDraft(
      'Here you go:\n```json\n{"name": "Modbus Reviewer", "description": "Reviews\\nModbus drivers.", "access": "read-only", "instructions": "You review."}\n```',
    )
    expect(draft).toEqual({
      name: "modbus-reviewer",
      description: "Reviews Modbus drivers.",
      access: "read-only",
      instructions: "You review.",
    })
  })

  test("falls back to read-only for an unknown access level", () => {
    expect(parseDraft('{"name": "x", "instructions": "y", "access": "root"}').access).toBe("read-only")
  })

  test("rejects an answer without instructions", () => {
    expect(() => parseDraft('{"name": "x"}')).toThrow("missing a name or instructions")
    expect(() => parseDraft("no json here")).toThrow("did not answer")
  })
})

describe("render", () => {
  test("a read-only agent may not edit or run commands", () => {
    expect(render({ name: "r", description: 'Says "hi"', access: "read-only", instructions: "Body" })).toBe(
      [
        "---",
        'description: "Says \\"hi\\""',
        "mode: all",
        "permissions:",
        "  - action: edit",
        '    resource: "*"',
        "    effect: deny",
        "  - action: shell",
        '    resource: "*"',
        "    effect: deny",
        "---",
        "",
        "Body",
        "",
      ].join("\n"),
    )
  })

  test("a full-access agent gets no extra rules", () => {
    expect(render({ name: "f", description: "d", access: "full", instructions: "B" })).not.toContain("permissions:")
  })
})
