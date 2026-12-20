import { describe, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { pathToFileURL } from "url"
import { Brand } from "../src/brand.js"

describe("brand", () => {
  test("pick uses the new folder unless only the old one exists", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "rockycode-brand-"))
    const current = path.join(root, "rockycode")
    const old = path.join(root, "opencode")
    expect(Brand.pick(current, old)).toBe(current)
    fs.mkdirSync(old)
    expect(Brand.pick(current, old)).toBe(old)
    fs.mkdirSync(current)
    expect(Brand.pick(current, old)).toBe(current)
    fs.rmSync(root, { recursive: true, force: true })
  })

  test("aliasEnv copies ROCKYCODE_ variables to the names the code reads", () => {
    const env: NodeJS.ProcessEnv = {
      ROCKYCODE_EGRESS_ALLOW: "llm.example.corp",
      OPENCODE_MODELS_URL: "http://mirror.local",
      OPENCODE_CONFIG_DIR: "/old",
      ROCKYCODE_CONFIG_DIR: "/new",
      ROCKYCODE_: "ignored",
    }
    Brand.aliasEnv(env)
    expect(env.OPENCODE_EGRESS_ALLOW).toBe("llm.example.corp")
    expect(env.OPENCODE_MODELS_URL).toBe("http://mirror.local")
    expect(env.OPENCODE_CONFIG_DIR).toBe("/new")
    expect(env.OPENCODE_).toBeUndefined()
  })

  test("env names the variable people set", () => {
    expect(Brand.env("OPENCODE_EGRESS_ALLOW")).toBe("ROCKYCODE_EGRESS_ALLOW")
    expect(Brand.env("HOME")).toBe("HOME")
  })

  test("config files load the rockycode names last so they win", () => {
    expect(Brand.configFiles).toEqual(["opencode.json", "opencode.jsonc", "rockycode.json", "rockycode.jsonc"])
    expect(Brand.projectFolders).toEqual([".opencode", ".rockycode"])
  })

  test("system folders for each platform", () => {
    expect(Brand.systemDirectories("linux")).toEqual({ current: "/etc/rockycode", legacy: "/etc/opencode" })
    expect(Brand.systemDirectories("darwin")).toEqual({
      current: "/Library/Application Support/rockycode",
      legacy: "/Library/Application Support/opencode",
    })
    expect(Brand.systemDirectories("win32", "D:\\")).toEqual({
      current: "D:\\ProgramData\\rockycode",
      legacy: "D:\\ProgramData\\opencode",
    })
  })

  test("global folders stay on opencode until a rockycode folder exists", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "rockycode-roots-"))
    const env = {
      XDG_DATA_HOME: path.join(root, "data"),
      XDG_CACHE_HOME: path.join(root, "cache"),
      XDG_CONFIG_HOME: path.join(root, "config"),
      XDG_STATE_HOME: path.join(root, "state"),
    }
    fs.mkdirSync(path.join(env.XDG_CONFIG_HOME, "opencode"), { recursive: true })
    fs.mkdirSync(path.join(env.XDG_DATA_HOME, "opencode"), { recursive: true })
    fs.mkdirSync(path.join(env.XDG_DATA_HOME, "rockycode"), { recursive: true })
    const module = pathToFileURL(path.join(import.meta.dir, "../src/global-roots.ts")).href
    const result = Bun.spawnSync({
      cmd: [
        process.execPath,
        "-e",
        `const { roots } = await import(${JSON.stringify(module)}); console.log(JSON.stringify(roots("rockycode", "opencode")))`,
      ],
      env: { ...process.env, ...env },
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(result.exitCode, result.stderr.toString()).toBe(0)
    expect(JSON.parse(result.stdout.toString())).toEqual({
      data: path.join(env.XDG_DATA_HOME, "rockycode"),
      cache: path.join(env.XDG_CACHE_HOME, "rockycode"),
      config: path.join(env.XDG_CONFIG_HOME, "opencode"),
      state: path.join(env.XDG_STATE_HOME, "rockycode"),
      tmp: path.join(os.tmpdir(), "rockycode"),
    })
    fs.rmSync(root, { recursive: true, force: true })
  })
})
