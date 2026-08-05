import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import type { Config } from "../config/load.js"
import { home } from "../store/runs.js"

/** Parse `owner/name` (also accepts https://github.com/owner/name[.git]). */
export function parseGithubRepo(raw: string): { owner: string; name: string; full: string } {
  let s = raw.trim().replace(/\.git$/i, "")
  const m = s.match(/github\.com[:/]([^/]+)\/([^/]+)/i)
  if (m) {
    return { owner: m[1]!, name: m[2]!, full: `${m[1]}/${m[2]}` }
  }
  const parts = s.replace(/^\/+/, "").split("/").filter(Boolean)
  if (parts.length === 2 && /^[\w.-]+$/.test(parts[0]!) && /^[\w.-]+$/.test(parts[1]!)) {
    return { owner: parts[0]!, name: parts[1]!, full: `${parts[0]}/${parts[1]}` }
  }
  throw new Error(
    `invalid github repo "${raw}" — use owner/name (e.g. aitrio/sem-app), not a random local path`,
  )
}

/**
 * Managed clone path: ~/.replaceme/repos/<owner>/<name>
 * User never invents this; ReplaceMe owns the workspace layout.
 */
export function managedRepoPath(githubRepo: string): string {
  const { owner, name } = parseGithubRepo(githubRepo)
  return path.join(home(), "repos", owner, name)
}

/** Local directory OpenCode / worktrees use. Prefer managed path from github_repo. */
export function resolveRepoPath(cfg: Pick<Config, "repo" | "github_repo">): string {
  if (cfg.github_repo?.trim()) {
    return managedRepoPath(cfg.github_repo)
  }
  if (cfg.repo?.trim()) return path.resolve(cfg.repo)
  throw new Error("no workspace — set github_repo (owner/name) via `replaceme setup` or config")
}

export function isGitRepo(dir: string): boolean {
  return fs.existsSync(path.join(dir, ".git"))
}

function git(args: string[], cwd?: string, env?: NodeJS.ProcessEnv): { ok: boolean; out: string } {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: env ?? process.env,
  })
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim()
  return { ok: r.status === 0, out }
}

/**
 * Ensure the managed clone exists for cfg.github_repo.
 * Clones via HTTPS; pass token for private repos (x-access-token).
 */
export function ensureWorkspace(
  cfg: Pick<Config, "repo" | "github_repo" | "base_branch">,
  opts?: { token?: string; fetch?: boolean },
): { path: string; github_repo: string; cloned: boolean } {
  const full = cfg.github_repo?.trim()
  if (!full) {
    // Legacy: single absolute path only
    const p = path.resolve(cfg.repo)
    if (!isGitRepo(p)) {
      throw new Error(
        `legacy repo path is not a git checkout: ${p} — re-run setup and set GitHub owner/name`,
      )
    }
    return { path: p, github_repo: "", cloned: false }
  }

  const { full: github_repo, owner, name } = parseGithubRepo(full)
  const dest = managedRepoPath(github_repo)
  fs.mkdirSync(path.dirname(dest), { recursive: true })

  if (isGitRepo(dest)) {
    if (opts?.fetch) {
      git(["fetch", "--all", "--prune"], dest, process.env)
    }
    return { path: dest, github_repo, cloned: false }
  }

  if (fs.existsSync(dest) && fs.readdirSync(dest).length > 0) {
    throw new Error(
      `workspace path exists but is not a git repo: ${dest} — remove it or pick another github_repo`,
    )
  }

  const authUrl = opts?.token
    ? `https://x-access-token:${opts.token}@github.com/${owner}/${name}.git`
    : `https://github.com/${owner}/${name}.git`

  const branch = cfg.base_branch || "main"
  const clone = git(
    ["clone", "--branch", branch, "--single-branch", authUrl, dest],
    undefined,
    process.env,
  )
  if (!clone.ok) {
    // retry without branch pin (default branch may differ)
    const clone2 = git(["clone", authUrl, dest], undefined, process.env)
    if (!clone2.ok) {
      throw new Error(
        `git clone failed for ${github_repo}: ${clone2.out || clone.out}\n` +
          `Install the GitHub App on this repo, or clone manually into ${dest}`,
      )
    }
  }

  // rewrite remote to clean URL (no token in config)
  git(["remote", "set-url", "origin", `https://github.com/${owner}/${name}.git`], dest)

  return { path: dest, github_repo, cloned: true }
}

/** Ensure every `owner/name` is cloned under managed paths. */
export function ensureManyWorkspaces(
  githubRepos: string[],
  opts?: { token?: string; base_branch?: string },
): { github_repo: string; path: string; cloned: boolean }[] {
  const base = opts?.base_branch ?? "main"
  return githubRepos.map((full) => {
    const parsed = parseGithubRepo(full)
    const r = ensureWorkspace(
      { github_repo: parsed.full, repo: managedRepoPath(parsed.full), base_branch: base },
      { token: opts?.token },
    )
    return { github_repo: r.github_repo, path: r.path, cloned: r.cloned }
  })
}

/**
 * Multi-repo OpenCode root: ~/.replaceme/bundles/<TICKET>/
 * Contains symlinks (or junctions) to each worktree/checkout named by repo short name.
 */
export function bundlePath(ticketKey: string): string {
  return path.join(home(), "bundles", ticketKey)
}

export function linkIntoBundle(
  ticketKey: string,
  entries: { github_repo: string; targetPath: string }[],
): string {
  const root = bundlePath(ticketKey)
  fs.mkdirSync(root, { recursive: true })
  // clean old links
  for (const name of fs.readdirSync(root)) {
    const p = path.join(root, name)
    try {
      fs.lstatSync(p)
      fs.rmSync(p, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
  for (const e of entries) {
    const { name } = parseGithubRepo(e.github_repo)
    const link = path.join(root, name)
    try {
      fs.symlinkSync(e.targetPath, link, "dir")
    } catch {
      // Windows / no symlink: shallow copy is wrong; use junction or just nested path note
      try {
        fs.symlinkSync(e.targetPath, link, "junction")
      } catch {
        // last resort: write a pointer file (OpenCode may still read monorepo via absolute paths in prompt)
        fs.writeFileSync(
          path.join(root, `${name}.path`),
          e.targetPath + "\n",
          "utf8",
        )
      }
    }
  }
  // README for the agent
  fs.writeFileSync(
    path.join(root, "REPOS.md"),
    [
      `# Multi-repo workspace for ${ticketKey}`,
      ``,
      `Each subdirectory (or *.path file) is one GitHub repository.`,
      ...entries.map((e) => `- \`${e.github_repo}\` → ${e.targetPath}`),
      ``,
    ].join("\n"),
    "utf8",
  )
  return root
}
