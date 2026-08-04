import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

/** Strip tokens from error output so logs never leak secrets. */
export function redactSecrets(text: string): string {
  return text
    .replace(/Bearer\s+\S+/gi, "Bearer ***")
    .replace(/Basic\s+[A-Za-z0-9+/=]+/g, "Basic ***")
    .replace(/x-access-token:[^@\s"']+/gi, "x-access-token:***")
    .replace(/ghs_[A-Za-z0-9_./+-]+/g, "ghs_***")
    .replace(/ghp_[A-Za-z0-9_./+-]+/g, "ghp_***")
}

export function sh(
  cmd: string,
  args: string[],
  cwd?: string,
  env?: NodeJS.ProcessEnv,
): string {
  try {
    return execFileSync(cmd, args, {
      cwd,
      encoding: "utf8",
      env: env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim()
  } catch (e) {
    const err = e as { message?: string; stderr?: string; stdout?: string }
    const raw = [err.message, err.stderr, err.stdout].filter(Boolean).join("\n")
    throw new Error(redactSecrets(raw || String(e)))
  }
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

/**
 * Push current HEAD to origin.
 * GitHub App installation tokens must use Basic auth as `x-access-token:TOKEN`
 * (Bearer is accepted by REST but rejected by git smart HTTP).
 */
export function push(dir: string, opts?: { token?: string }): void {
  if (opts?.token) {
    const basic = Buffer.from(`x-access-token:${opts.token}`, "utf8").toString("base64")
    sh(
      "git",
      [
        "-C",
        dir,
        "-c",
        "credential.helper=",
        "-c",
        `http.extraHeader=Authorization: Basic ${basic}`,
        "push",
        "-u",
        "origin",
        "HEAD",
      ],
      undefined,
      { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    )
    return
  }
  sh("git", ["-C", dir, "push", "-u", "origin", "HEAD"])
}
