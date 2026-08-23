import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ensureWorktree, sh } from "../git/worktree.js"
import { commitInRepoPlan, inRepoPlanPath } from "./in-repo.js"

let tmp: string
let repo: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-plan-"))
  repo = path.join(tmp, "repo")
  sh("git", ["init", "-b", "main", repo])
  sh("git", ["-C", repo, "config", "user.email", "t@t"])
  sh("git", ["-C", repo, "config", "user.name", "t"])
  fs.writeFileSync(path.join(repo, "README.md"), "x")
  sh("git", ["-C", repo, "add", "."])
  sh("git", ["-C", repo, "commit", "-m", "init"])
})

afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe("commitInRepoPlan", () => {
  it("writes docs/plans/KEY.md and commits with the ticket key", () => {
    const wt = ensureWorktree(repo, "SEM-9", "main")
    const md = `# SEM-9 — landing\n\n## Goal\n\nA page.\n\n## Steps\n\n- [ ] html\n\n\`\`\`replaceme-board\n{"labels":["replaceme"]}\n\`\`\`\n`
    expect(commitInRepoPlan(wt, "SEM-9", md)).toBe(true)
    const rel = inRepoPlanPath("SEM-9")
    const body = fs.readFileSync(path.join(wt, rel), "utf8")
    expect(body).toContain("SEM-9")
    expect(body).not.toContain("replaceme-board")
    expect(sh("git", ["-C", wt, "log", "-1", "--pretty=%s"])).toBe("SEM-9: add implementation plan")
    expect(commitInRepoPlan(wt, "SEM-9", md)).toBe(false)
  })
})
