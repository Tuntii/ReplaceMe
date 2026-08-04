import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { configPath, tryLoadConfig } from "../config/load.js"
import { createJiraClient } from "../jira/session.js"
import {
  hasGithubAppClientSecret,
  hasJiraOAuthSession,
  hasJiraToken,
} from "../secrets/keychain.js"
import { verifyGithubAppFromConfig } from "./auth-github.js"

export type CheckLevel = "ok" | "warn" | "fail"

export interface Check {
  name: string
  level: CheckLevel
  detail: string
}

function sh(cmd: string, args: string[]): { ok: boolean; out: string } {
  const r = spawnSync(cmd, args, { encoding: "utf8" })
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim()
  return { ok: r.status === 0, out }
}

/** Non-interactive health check for bot teammate posture. */
export async function runDoctor(): Promise<{ checks: Check[]; exitCode: number }> {
  const checks: Check[] = []
  const push = (c: Check) => checks.push(c)

  const cfg = tryLoadConfig()
  if (!cfg) {
    push({ name: "config", level: "fail", detail: `missing ${configPath()} — run \`replaceme setup\`` })
    return { checks, exitCode: 1 }
  }
  push({
    name: "config",
    level: "ok",
    detail: `${configPath()} · project=${cfg.project} · mode=${cfg.identity.mode}`,
  })

  // Identity posture
  const sameEmail =
    !cfg.operator_email || cfg.operator_email.toLowerCase() === cfg.email.toLowerCase()
  if (cfg.identity.mode === "bot" && sameEmail) {
    push({
      name: "bot-vs-operator",
      level: "warn",
      detail:
        "email == operator_email — still one identity. Create a bot Atlassian user for `email`, keep your human mail in operator_email.",
    })
  } else if (cfg.identity.mode === "bot") {
    push({
      name: "bot-vs-operator",
      level: "ok",
      detail: `bot=${cfg.email} · operator=${cfg.operator_email}`,
    })
  } else {
    push({
      name: "bot-vs-operator",
      level: "warn",
      detail: `identity.mode=personal — fine for dogfood; set mode=bot + separate accounts for real use`,
    })
  }

  // Repo
  if (!fs.existsSync(cfg.repo)) {
    push({ name: "repo", level: "fail", detail: `path missing: ${cfg.repo}` })
  } else if (!fs.existsSync(path.join(cfg.repo, ".git"))) {
    push({ name: "repo", level: "fail", detail: `not a git repo: ${cfg.repo}` })
  } else {
    push({ name: "repo", level: "ok", detail: cfg.repo })
  }

  // Binaries
  for (const bin of ["git", "gh", cfg.opencode_bin]) {
    const r = sh("which", [bin])
    push({
      name: `bin:${bin}`,
      level: r.ok ? "ok" : "fail",
      detail: r.ok ? r.out : `${bin} not on PATH`,
    })
  }

  // gh binary still required (CLI wrapper for PR API)
  const ghBin = sh("which", ["gh"])
  push({
    name: "bin:gh-cli",
    level: ghBin.ok ? "ok" : "fail",
    detail: ghBin.ok ? ghBin.out : "gh not on PATH (needed to call GitHub API)",
  })

  if (cfg.github.auth === "pat") {
    const gh = sh("gh", ["api", "user", "-q", ".login"])
    if (!gh.ok) {
      push({
        name: "github-gh",
        level: "fail",
        detail: `auth=pat but gh not authenticated — ${gh.out.slice(0, 120)}`,
      })
    } else {
      push({
        name: "github-gh",
        level: "ok",
        detail: `@${gh.out.trim()} · runtime auth=pat`,
      })
    }
  } else {
    push({
      name: "github-runtime",
      level: "ok",
      detail: `auth=app · official App replacemebott[bot] · install=${cfg.github.installation_id ?? "?"}`,
    })
  }

  // GitHub App credentials (stored for future primary; optional while auth=pat)
  if (cfg.github.app_id || cfg.github.installation_id || cfg.github.auth === "app") {
    const app = await verifyGithubAppFromConfig()
    push({
      name: "github-app",
      level: app.ok ? "ok" : cfg.github.auth === "app" ? "fail" : "warn",
      detail: app.detail,
    })
    const hasSecret = await hasGithubAppClientSecret()
    push({
      name: "github-oauth",
      level: hasSecret || cfg.github.client_id ? (hasSecret ? "ok" : "warn") : "warn",
      detail: hasSecret
        ? `client_id=${cfg.github.client_id ?? "?"} · client_secret in keychain (OAuth later)`
        : cfg.github.client_id
          ? "client_id set but no client_secret in keychain"
          : "no OAuth client credentials (ok until user-login flow)",
    })
  } else {
    push({
      name: "github-app",
      level: "warn",
      detail: "not configured — run `replaceme auth-github` (optional until App is primary)",
    })
  }

  // Jira auth
  if (cfg.jira.auth === "oauth") {
    const sess = await hasJiraOAuthSession()
    push({
      name: "jira-oauth",
      level: sess && cfg.jira.client_id && cfg.jira.cloud_id ? "ok" : "fail",
      detail: sess
        ? `client_id=${cfg.jira.client_id} · cloud_id=${cfg.jira.cloud_id} · refresh in keychain`
        : "auth=oauth but no session — run `replaceme auth-jira`",
    })
  } else {
    const hasTok = await hasJiraToken()
    push({
      name: "jira-token",
      level: hasTok ? "ok" : "fail",
      detail: hasTok
        ? "API token present (fallback mode)"
        : "no API token — run `replaceme auth` or switch to `replaceme auth-jira`",
    })
  }

  try {
    const client = await createJiraClient(cfg)
    const issues = await client.myOpenIssues(cfg.project)
    push({
      name: "jira-api",
      level: "ok",
      detail: `${cfg.site} · ${cfg.project}: ${issues.length} open issue(s) for current identity · auth=${cfg.jira.auth}`,
    })
    if (issues.length === 0) {
      push({
        name: "jira-queue",
        level: "warn",
        detail: "no open assigned issues — assign a ticket to the bot user",
      })
    }
  } catch (e) {
    push({
      name: "jira-api",
      level: "fail",
      detail: String(e instanceof Error ? e.message : e),
    })
  }

  // Lifecycle flags
  push({
    name: "lifecycle",
    level: "ok",
    detail: `plan_ai=${cfg.plan_ai} auto_plan=${cfg.auto_plan_on_assign} tests=${cfg.run_tests} review=${cfg.auto_review}`,
  })

  const fails = checks.filter((c) => c.level === "fail").length
  const warns = checks.filter((c) => c.level === "warn").length
  return { checks, exitCode: fails > 0 ? 1 : warns > 0 ? 0 : 0 }
}

export function printDoctor(checks: Check[]): void {
  console.log(`replaceme doctor\n${"─".repeat(48)}`)
  for (const c of checks) {
    const tag = c.level === "ok" ? "OK  " : c.level === "warn" ? "WARN" : "FAIL"
    console.log(`${tag}  ${c.name.padEnd(18)} ${c.detail}`)
  }
  console.log(`${"─".repeat(48)}`)
  console.log("See docs/bot-lifecycle.md for bot account setup.")
}
