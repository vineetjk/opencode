import { describe, expect, test } from "bun:test"
import { createPatch } from "diff"
import { original } from "../src/core/patch"

describe("original", () => {
  test("rebuilds the text before an edit", () => {
    const before = "one\ntwo\nthree\nfour\n"
    const after = "one\n2\nthree\nfour\nfive\n"
    expect(original(after, createPatch("file.txt", before, after))).toBe(before)
  })

  test("rebuilds a file the session created as empty", () => {
    const after = "new file\n"
    expect(original(after, createPatch("file.txt", "", after))).toBe("")
  })

  test("still fits when an unrelated part of the file changed since", () => {
    const before = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n"
    const after = "a\nB\nc\nd\ne\nf\ng\nh\ni\nj\n"
    const patch = createPatch("file.txt", before, after)
    expect(original(after.replace("j\n", "J\n"), patch)).toBe(before.replace("j\n", "J\n"))
  })

  test("gives up when the changed lines were edited again", () => {
    const before = "a\nb\nc\n"
    const after = "a\nB\nc\n"
    expect(original("x\ny\nz\n", createPatch("file.txt", before, after))).toBeUndefined()
  })
})
