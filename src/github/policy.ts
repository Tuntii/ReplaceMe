/**
 * Policy pack: does this repo actually make the human gates real?
 * Read-only — never changes repo settings, only reports.
 */
import { spawnSync } from "node:child_process"
import type { CheckLevel } from "../cli/doctor.js"

export interface PolicyFinding {
  name: string
  level: CheckLevel
  detail: string
}

export type PolicyRunner = (args: string[]) => { ok: boolean; out: string }

function ghRun(env?: NodeJS.ProcessEnv): PolicyRunner {
  return (args) => {
    const r = spawnSync("gh", args, { encoding: "utf8", env: env ?? process.env })
    const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim()
    return { ok: r.status === 0, out }
  }
}

type ErrorKind = "auth" | "enoent" | "notfound" | "other"

function classify(out: string): ErrorKind {
  if (/ENOENT/i.test(out)) return "enoent"
  if (/\b40[13]\b|Resource not accessible|Bad credentials/i.test(out)) return "auth"
  if (/\b404\b|not protected/i.test(out)) return "notfound"
  return "other"
}

function checkRequiredChecks(repo: string, baseBranch: string, run: PolicyRunner): PolicyFinding {
  const name = `policy:${repo}:required-checks`
  const r = run([
    "api",
    `repos/${repo}/branches/${baseBranch}/protection`,
    "--jq",
    '(.required_status_checks.contexts // []) | join(",")',
  ])
  if (r.ok) {
    const contexts = r.out.trim()
    if (contexts.length > 0) {
      return { name, level: "ok", detail: `required checks: ${contexts.split(",").join(", ")}` }
    }
    return {
      name,
      level: "fail",
      detail: `no required status checks on ${baseBranch} — a red PR can still be merged`,
    }
  }
  const kind = classify(r.out)
  if (kind === "auth") {
    return { name, level: "warn", detail: `cannot read branch protection (needs admin read on ${repo})` }
  }
  if (kind === "enoent") {
    return { name, level: "warn", detail: `gh not available: ${r.out.slice(0, 160)}` }
  }
  if (kind === "notfound") {
    return {
      name,
      level: "fail",
      detail: `no required status checks on ${baseBranch} — a red PR can still be merged`,
    }
  }
  // unparseable / unexpected — defensive, never a false "fail"
  return { name, level: "warn", detail: `could not determine branch protection: ${r.out.slice(0, 160)}` }
}

const CODEOWNERS_PATHS = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"]

function checkCodeowners(repo: string, run: PolicyRunner): PolicyFinding {
  const name = `policy:${repo}:codeowners`
  for (const p of CODEOWNERS_PATHS) {
    const r = run(["api", `repos/${repo}/contents/${p}`])
    if (r.ok) {
      return { name, level: "ok", detail: `found at ${p}` }
    }
    const kind = classify(r.out)
    if (kind === "auth") {
      return { name, level: "warn", detail: `cannot read CODEOWNERS: ${r.out.slice(0, 160)}` }
    }
    if (kind === "enoent") {
      return { name, level: "warn", detail: `gh not available: ${r.out.slice(0, 160)}` }
    }
    // notfound / other — try the next candidate path
  }
  return { name, level: "warn", detail: "no CODEOWNERS — no human is auto-requested on bot PRs" }
}

/** Read-only branch-protection + CODEOWNERS posture for one repo. Never throws. */
export function checkRepoPolicy(
  repo: string,
  baseBranch: string,
  env?: NodeJS.ProcessEnv,
  run: PolicyRunner = ghRun(env),
): PolicyFinding[] {
  try {
    return [checkRequiredChecks(repo, baseBranch, run), checkCodeowners(repo, run)]
  } catch (e) {
    const detail = String(e instanceof Error ? e.message : e)
    return [
      { name: `policy:${repo}:required-checks`, level: "warn", detail },
      { name: `policy:${repo}:codeowners`, level: "warn", detail },
    ]
  }
}

/** True if docs/plans/<key>.md would actually reach a PR from this local clone. */
export function checkPlanPath(dir: string): PolicyFinding {
  const name = "policy:plan-path"
  try {
    const r = spawnSync("git", ["-C", dir, "check-ignore", "-q", "docs/plans/AB-1.md"], {
      encoding: "utf8",
    })
    // check-ignore: 0 ignored, 1 not ignored, anything else (or no git at all)
    // is an error — reporting that as "ok" would hide a broken clone.
    if (r.error || r.status === null || r.status > 1) {
      return { name, level: "warn", detail: `could not check ${dir}: ${r.error?.message ?? r.stderr?.trim() ?? `exit ${r.status}`}` }
    }
    if (r.status === 0) {
      return { name, level: "fail", detail: "docs/plans/ is gitignored — the plan would never reach the PR" }
    }
    return { name, level: "ok", detail: "docs/plans/ is tracked" }
  } catch (e) {
    return { name, level: "warn", detail: String(e instanceof Error ? e.message : e) }
  }
}
