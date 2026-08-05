import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { tryLoadConfig, writeConfig } from "../config/load.js"
import { runConfigTui } from "./config-tui.js"

let tmp: string
let log: string[]

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-cfg-tui-"))
  process.env.REPLACEME_HOME = tmp
  log = []
  const orig = console.log
  console.log = (...a: unknown[]) => {
    log.push(a.map(String).join(" "))
    orig(...a)
  }
  writeConfig({
    site: "https://x.atlassian.net",
    email: "bot@x.com",
    project: "AB",
    repo: "/tmp/repo",
    opencode_model: "xai/old",
  })
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
  delete process.env.REPLACEME_HOME
})

describe("runConfigTui non-interactive", () => {
  it("show prints model", async () => {
    await runConfigTui(["show"])
    expect(log.join("\n")).toContain("xai/old")
  })

  it("model sets and clears", async () => {
    await runConfigTui(["model", "deepseek/deepseek-chat"])
    expect(tryLoadConfig()?.opencode_model).toBe("deepseek/deepseek-chat")
    await runConfigTui(["model", "clear"])
    expect(tryLoadConfig()?.opencode_model).toBeUndefined()
  })

  it("plan_ai toggles", async () => {
    await runConfigTui(["plan_ai", "on"])
    expect(tryLoadConfig()?.plan_ai).toBe(true)
    await runConfigTui(["plan_ai", "off"])
    expect(tryLoadConfig()?.plan_ai).toBe(false)
  })
})
