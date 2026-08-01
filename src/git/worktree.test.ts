import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ensureWorktree, hasNewCommits, push, sh } from "./worktree.js"

let tmp: string
let repo: string
let remote: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-git-"))
  remote = path.join(tmp, "remote.git")
  repo = path.join(tmp, "repo")
  sh("git", ["init", "--bare", "-b", "main", remote])
  sh("git", ["clone", remote, repo])
  sh("git", ["-C", repo, "config", "user.email", "t@t"])
  sh("git", ["-C", repo, "config", "user.name", "t"])
  fs.writeFileSync(path.join(repo, "a.txt"), "a")
  sh("git", ["-C", repo, "add", "."])
  sh("git", ["-C", repo, "commit", "-m", "init"])
  sh("git", ["-C", repo, "push", "-u", "origin", "main"])
})

afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe("worktree", () => {
  it("creates a branch worktree, detects commits, pushes, and is reusable", () => {
    const wt = ensureWorktree(repo, "AB-1", "main")
    expect(fs.existsSync(path.join(wt, "a.txt"))).toBe(true)
    expect(sh("git", ["-C", wt, "branch", "--show-current"])).toBe("replaceme/AB-1")

    expect(hasNewCommits(wt, "main")).toBe(false)
    fs.writeFileSync(path.join(wt, "b.txt"), "b")
    sh("git", ["-C", wt, "add", "."])
    sh("git", ["-C", wt, "commit", "-m", "work"])
    expect(hasNewCommits(wt, "main")).toBe(true)

    push(wt)
    expect(sh("git", ["-C", remote, "branch", "--list", "replaceme/AB-1"])).toContain("replaceme/AB-1")

    // resume path: same dir returned, no error
    expect(ensureWorktree(repo, "AB-1", "main")).toBe(wt)
  })

  it("reattaches when the worktree dir is gone but the branch exists", () => {
    const wt = ensureWorktree(repo, "AB-2", "main")
    fs.rmSync(wt, { recursive: true, force: true })
    sh("git", ["-C", repo, "worktree", "prune"])
    const again = ensureWorktree(repo, "AB-2", "main")
    expect(sh("git", ["-C", again, "branch", "--show-current"])).toBe("replaceme/AB-2")
  })
})
