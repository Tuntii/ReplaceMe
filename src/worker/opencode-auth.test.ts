import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  hasOpencodeCredentials,
  listOpencodeCredentials,
  opencodeAuthPath,
} from "./opencode-auth.js"

let tmp: string
let prevXdg: string | undefined

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-oc-"))
  prevXdg = process.env.XDG_DATA_HOME
  process.env.XDG_DATA_HOME = tmp
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
  if (prevXdg === undefined) delete process.env.XDG_DATA_HOME
  else process.env.XDG_DATA_HOME = prevXdg
})

describe("opencode-auth", () => {
  it("returns empty when auth.json missing", () => {
    expect(listOpencodeCredentials()).toEqual([])
    expect(hasOpencodeCredentials()).toBe(false)
    expect(opencodeAuthPath()).toBe(path.join(tmp, "opencode", "auth.json"))
  })

  it("lists providers without exposing secrets", () => {
    const file = opencodeAuthPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(
      file,
      JSON.stringify({
        xai: { type: "oauth", refresh: "secret", access: "secret" },
        deepseek: { type: "api", key: "sk-secret" },
      }),
    )
    const list = listOpencodeCredentials()
    expect(list).toEqual([
      { provider: "xai", type: "oauth" },
      { provider: "deepseek", type: "api" },
    ])
    expect(hasOpencodeCredentials()).toBe(true)
    expect(JSON.stringify(list)).not.toContain("secret")
  })
})
