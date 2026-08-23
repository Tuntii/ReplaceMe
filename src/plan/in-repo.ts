/**
 * Native spec: the approved plan lives on the branch, not only in ~/.replaceme.
 * Path: docs/plans/<KEY>.md
 */
import fs from "node:fs"
import path from "node:path"
import { sh } from "../git/worktree.js"
import { stripBoardMeta } from "./board-meta.js"

export function inRepoPlanPath(key: string): string {
  return path.join("docs", "plans", `${key}.md`)
}

export function inRepoPlanBody(planMarkdown: string, key: string): string {
  const clean = stripBoardMeta(planMarkdown).trim()
  const banner = `<!-- ReplaceMe approved plan for ${key}. Edit only with a new rpm plan + approve. -->\n\n`
  if (clean.includes("ReplaceMe approved plan")) return `${clean}\n`
  return `${banner}${clean}\n`
}

/**
 * Write + commit the plan in a worktree. Returns true if a commit was created.
 * Idempotent: no commit if the file is already identical.
 */
export function commitInRepoPlan(
  worktree: string,
  key: string,
  planMarkdown: string,
): boolean {
  if (!fs.existsSync(worktree)) return false
  const rel = inRepoPlanPath(key)
  const abs = path.join(worktree, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const next = inRepoPlanBody(planMarkdown, key)
  const prev = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : ""
  if (prev === next) return false
  fs.writeFileSync(abs, next)

  sh("git", ["-C", worktree, "add", "--", rel])
  const staged = sh("git", ["-C", worktree, "diff", "--cached", "--name-only"])
  if (!staged.includes(`${key}.md`)) return false
  sh("git", [
    "-C",
    worktree,
    "-c",
    "user.name=replacemebott[bot]",
    "-c",
    "user.email=replacemebott[bot]@users.noreply.github.com",
    "commit",
    "-m",
    `${key}: add implementation plan`,
  ])
  return true
}

/** True if HEAD vs base has any path other than docs/plans/*.md */
export function hasProductChanges(dir: string, base: string): boolean {
  try {
    const names = sh("git", ["-C", dir, "diff", "--name-only", `${base}...HEAD`])
    return names.split("\n").some((f) => {
      const t = f.trim()
      return t.length > 0 && !t.startsWith("docs/plans/")
    })
  } catch {
    return false
  }
}

export function plantPlanInWorktrees(
  dirs: string[],
  key: string,
  planMarkdown: string,
  log?: (msg: string) => void,
): number {
  let n = 0
  for (const dir of dirs) {
    try {
      if (commitInRepoPlan(dir, key, planMarkdown)) {
        n++
        log?.(`${key}: committed ${inRepoPlanPath(key)} in ${dir}`)
      }
    } catch (e) {
      log?.(`${key}: in-repo plan skip (${dir}): ${e instanceof Error ? e.message : e}`)
    }
  }
  return n
}
