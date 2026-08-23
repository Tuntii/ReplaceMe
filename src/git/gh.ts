import { execFileSync } from "node:child_process"
import { sh } from "./worktree.js"

export type GhEnv = NodeJS.ProcessEnv

/** Existing PR URL for the current branch, or undefined. Makes PR creation idempotent. */
export function prView(dir: string, env?: GhEnv): string | undefined {
  try {
    return sh("gh", ["pr", "view", "--json", "url", "--jq", ".url"], dir, env) || undefined
  } catch {
    return undefined
  }
}

export function prCreate(dir: string, title: string, body: string, env?: GhEnv): string {
  return sh("gh", ["pr", "create", "--title", title, "--body", body], dir, env)
}

/** Human-style review on the PR for the current branch. */
export function prReview(
  dir: string,
  body: string,
  event: "comment" | "approve" | "request-changes" = "comment",
  env?: GhEnv,
): void {
  const flag =
    event === "approve" ? "--approve" : event === "request-changes" ? "--request-changes" : "--comment"
  sh("gh", ["pr", "review", flag, "--body", body], dir, env)
}

export interface PrCheck {
  name: string
  state: string
  link?: string
}

export interface PrChecksResult {
  ok: boolean
  pending: boolean
  checks: PrCheck[]
  summary: string
  url?: string
}

const PASS_STATES = new Set(["SUCCESS", "SKIPPED", "NEUTRAL"])
const PENDING_STATES = new Set(["PENDING", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"])

function classify(state: string): "pass" | "pending" | "fail" {
  const s = state.toUpperCase()
  if (PASS_STATES.has(s)) return "pass"
  if (PENDING_STATES.has(s)) return "pending"
  return "fail"
}

/**
 * `gh pr checks` exits non-zero when checks are pending (8) or failing (1),
 * but still prints the JSON to stdout — so `sh()` (which throws on non-zero
 * and merges streams) can't be used here. Read stdout off either path.
 */
function ghChecksStdout(dir: string, env?: GhEnv): string {
  try {
    return execFileSync("gh", ["pr", "checks", "--json", "name,state,link"], {
      cwd: dir,
      encoding: "utf8",
      env: env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    })
  } catch (e) {
    return (e as { stdout?: string }).stdout ?? ""
  }
}

/** CI status for the current branch's PR — used to gate `pr_open` on real CI. */
export function prChecks(dir: string, env?: GhEnv): PrChecksResult {
  const raw = ghChecksStdout(dir, env)
  let checks: PrCheck[] = []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) checks = parsed
  } catch {
    // no parseable JSON on either path — repo has no checks configured
  }
  if (checks.length === 0) {
    return { ok: true, pending: false, checks: [], summary: "no checks configured" }
  }

  const failing = checks.filter((c) => classify(c.state) === "fail")
  const pending = checks.filter((c) => classify(c.state) === "pending")
  const passing = checks.filter((c) => classify(c.state) === "pass")
  const isPending = pending.length > 0
  const ok = failing.length === 0 && !isPending

  let summary: string
  if (failing.length > 0) {
    const f = failing[0]!
    summary = `${passing.length} passed, ${failing.length} failed: ${f.name}${f.link ? ` (${f.link})` : ""}`
  } else if (isPending) {
    summary = `${passing.length} passed, ${pending.length} pending`
  } else {
    summary = `all ${checks.length} checks passed`
  }

  const url = failing[0]?.link ?? checks[0]?.link

  return { ok, pending: isPending, checks, summary, url }
}
