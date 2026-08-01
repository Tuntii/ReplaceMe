import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

export function sh(cmd: string, args: string[], cwd?: string): string {
  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
}

export function worktreePath(repo: string, key: string): string {
  return path.join(repo, ".replaceme-wt", key)
}

export function branchName(key: string): string {
  return `replaceme/${key}`
}

/** Create (or reuse, for resume) the per-run worktree. */
export function ensureWorktree(repo: string, key: string, base: string): string {
  const dir = worktreePath(repo, key)
  if (fs.existsSync(dir)) return dir // resume reuses the existing worktree
  fs.mkdirSync(path.dirname(dir), { recursive: true })
  const branch = branchName(key)
  try {
    sh("git", ["-C", repo, "worktree", "add", dir, "-b", branch, base])
  } catch {
    // branch already exists (e.g. worktree was pruned) — attach to it
    sh("git", ["-C", repo, "worktree", "add", dir, branch])
  }
  return dir
}

export function hasNewCommits(dir: string, base: string): boolean {
  return Number(sh("git", ["-C", dir, "rev-list", "--count", `${base}..HEAD`])) > 0
}

export function push(dir: string): void {
  sh("git", ["-C", dir, "push", "-u", "origin", "HEAD"])
}
