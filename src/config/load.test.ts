import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { configPath, renderConfigToml, tryLoadConfig, writeConfig } from "./load.js"

let tmp: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-cfg-"))
  process.env.REPLACEME_HOME = tmp
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
  delete process.env.REPLACEME_HOME
})

describe("renderConfigToml / writeConfig", () => {
  it("round-trips through write + tryLoad", () => {
    const cfg = writeConfig({
      site: "https://acme.atlassian.net",
      email: "dev@acme.com",
      project: "AB",
      repo: "/home/dev/app",
      base_branch: "develop",
      poll_interval_sec: 20,
      opencode_model: "xai/grok-4.5",
      status: { in_progress: "In Progress", in_review: "Code Review" },
    })
    expect(cfg.project).toBe("AB")
    expect(cfg.status.in_review).toBe("Code Review")
    expect(cfg.opencode_model).toBe("xai/grok-4.5")
    expect(fs.existsSync(configPath())).toBe(true)
    expect(tryLoadConfig()?.email).toBe("dev@acme.com")
    expect(tryLoadConfig()?.opencode_model).toBe("xai/grok-4.5")
    expect(renderConfigToml({
      site: "https://acme.atlassian.net",
      email: "dev@acme.com",
      project: "AB",
      repo: "/home/dev/app",
    })).toContain("poll_interval_sec = 15")
    expect(renderConfigToml({
      site: "https://acme.atlassian.net",
      email: "dev@acme.com",
      project: "AB",
      repo: "/home/dev/app",
      opencode_model: "deepseek/deepseek-chat",
    })).toContain('opencode_model = "deepseek/deepseek-chat"')
  })

  it("rejects bad email", () => {
    expect(() =>
      writeConfig({
        site: "https://acme.atlassian.net",
        email: "not-an-email",
        project: "AB",
        repo: "/x",
      }),
    ).toThrow()
  })

  it("patchConfig updates model and booleans", async () => {
    const { patchConfig, tryLoadConfig } = await import("./load.js")
    writeConfig({
      site: "https://acme.atlassian.net",
      email: "dev@acme.com",
      project: "AB",
      repo: "/home/dev/app",
      plan_ai: false,
    })
    patchConfig({ opencode_model: "xai/grok-4.5", plan_ai: true })
    expect(tryLoadConfig()?.opencode_model).toBe("xai/grok-4.5")
    expect(tryLoadConfig()?.plan_ai).toBe(true)
    patchConfig({ opencode_model: null })
    expect(tryLoadConfig()?.opencode_model).toBeUndefined()
  })
})
