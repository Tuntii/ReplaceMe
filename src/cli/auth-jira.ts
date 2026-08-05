import readline from "node:readline/promises"
import { tryLoadConfig, writeConfig, type ConfigInput } from "../config/load.js"
import {
  DEFAULT_REDIRECT_URI,
  JIRA_OAUTH_SCOPES,
  listAccessibleResources,
  matchCloudId,
  runLocalOAuthLogin,
  storeClientSecret,
  storeOAuthSession,
} from "../jira/oauth.js"
import { jiraClient } from "../jira/client.js"

async function ask(
  rl: readline.Interface,
  label: string,
  opts?: { default?: string; required?: boolean },
): Promise<string> {
  const def = opts?.default
  const hint = def !== undefined && def !== "" ? ` [${def}]` : ""
  const answer = (await rl.question(`${label}${hint}: `)).trim()
  const value = answer || def || ""
  if (opts?.required !== false && !value) {
    console.error("  (required)")
    return ask(rl, label, opts)
  }
  return value
}

/**
 * Register / authorize an Atlassian OAuth 2.0 (3LO) app for Jira Cloud.
 * This is the self-hosted "Jira app" model (not Forge — no Atlassian hosting required).
 */
export async function runAuthJira(): Promise<void> {
  const existing = tryLoadConfig()
  if (!existing) throw new Error("no config — run `replaceme setup` first")

  const rl = readline.createInterface({ input: process.stdin, output: process.stderr })
  try {
    console.log(`
replaceme auth-jira — Atlassian OAuth app (3LO)
───────────────────────────────────────────────
Closest thing to a "Jira app" for self-hosted OSS (Forge needs Atlassian cloud runtime).

Create app:  https://developer.atlassian.com/console/myapps/
  1. Create → OAuth 2.0 integration
  2. Permissions → Jira API → add classic scopes:
       ${JIRA_OAUTH_SCOPES}
  3. Authorization → callback URL:
       ${DEFAULT_REDIRECT_URI}
  4. Settings → copy Client ID + Secret

Authorize as the **bot Atlassian user** (the one you assign tickets to).
Comments/transitions will appear as that user.
`)

    const client_id = await ask(rl, "OAuth Client ID", {
      default: existing.jira?.client_id ?? "",
      required: true,
    })
    const secret = await ask(rl, "OAuth Client secret (stored in keychain)", { required: true })
    await storeClientSecret(secret)
    console.log("client secret stored in OS keychain")

    console.log("\nStarting browser login…")
    const tok = await runLocalOAuthLogin({ client_id })
    await storeOAuthSession(tok.access_token, tok.expires_in, tok.refresh_token)
    console.log("access + refresh tokens stored")

    const resources = await listAccessibleResources(tok.access_token)
    console.log(`accessible sites (${resources.length}):`)
    for (const r of resources) console.log(`  - ${r.name}  ${r.url}  cloudId=${r.id}`)

    const cloud_id =
      matchCloudId(resources, existing.site) ??
      (await ask(rl, "cloud_id (pick from list)", {
        default: resources[0]?.id ?? "",
        required: true,
      }))

    // smoke test
    const client = jiraClient({
      site: existing.site,
      apiBase: `https://api.atlassian.com/ex/jira/${cloud_id}`,
      auth: { kind: "bearer", accessToken: tok.access_token },
    })
    const issues = await client.myOpenIssues(existing.project)
    console.log(`ok — project ${existing.project}: ${issues.length} open issue(s) for current OAuth user`)

    const input: ConfigInput = {
      site: existing.site,
      email: existing.email,
      operator_email: existing.operator_email,
      project: existing.project,
      repo: existing.repo,
      base_branch: existing.base_branch,
      github_repo: existing.github_repo,
      github_repos: existing.github_repos,
      opencode_bin: existing.opencode_bin,
      opencode_model: existing.opencode_model,
      poll_interval_sec: existing.poll_interval_sec,
      plan_ai: existing.plan_ai,
      auto_plan_on_assign: existing.auto_plan_on_assign,
      run_tests: existing.run_tests,
      auto_review: existing.auto_review,
      identity: existing.identity,
      github: existing.github,
      status: existing.status,
      jira: {
        auth: "oauth",
        client_id,
        cloud_id,
        redirect_uri: DEFAULT_REDIRECT_URI,
      },
    }
    writeConfig(input)
    console.log(`
done.

[jira] auth = "oauth" · cloud_id set
Serve will use OAuth access tokens (refresh automatically).

Fallback anytime:
  [jira] auth = "token"  +  replaceme auth  (API token)

Next: pnpm replaceme doctor && pnpm replaceme serve
`)
  } finally {
    rl.close()
  }
}
