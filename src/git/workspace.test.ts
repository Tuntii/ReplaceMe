import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { managedRepoPath, parseGithubRepo, resolveRepoPath } from "./workspace.js"

let tmp: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-ws-"))
  process.env.REPLACEME_HOME = tmp
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
  delete process.env.REPLACEME_HOME
})

describe("parseGithubRepo", () => {
  it("parses owner/name", () => {
    expect(parseGithubRepo("aitrio/sem-app")).toEqual({
      owner: "aitrio",
      name: "sem-app",
      full: "aitrio/sem-app",
    })
  })

  it("parses github URLs", () => {
    expect(parseGithubRepo("https://github.com/aitrio/sem-app.git").full).toBe("aitrio/sem-app")
  })

  it("rejects free-form paths", () => {
    expect(() => parseGithubRepo("/home/me/Projeler/foo")).toThrow(/owner\/name/)
  })
})

describe("managedRepoPath", () => {
  it("lives under REPLACEME_HOME/repos", () => {
    expect(managedRepoPath("aitrio/sem-app")).toBe(path.join(tmp, "repos", "aitrio", "sem-app"))
  })
})

describe("resolveRepoPath", () => {
  it("prefers managed path from github_repo", () => {
    expect(
      resolveRepoPath({
        github_repo: "aitrio/sem-app",
        repo: "/legacy/path",
      }),
    ).toBe(path.join(tmp, "repos", "aitrio", "sem-app"))
  })

  it("falls back to legacy repo", () => {
    expect(resolveRepoPath({ repo: "/legacy/path" })).toBe(path.resolve("/legacy/path"))
  })
})
