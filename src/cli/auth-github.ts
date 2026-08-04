import fs from "node:fs"
import path from "node:path"
import readline from "node:readline/promises"
import { loadConfig, tryLoadConfig, writeConfig, type ConfigInput } from "../config/load.js"
import {
  createInstallationToken,
  defaultPrivateKeyPath,
  listInstallationRepos,
  resolvePrivateKeyPath,
  writePrivateKeyPem,
  type GitHubAppConfig,
} from "../github/app-auth.js"
import { home } from "../store/runs.js"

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

function yn(raw: string, defaultYes: boolean): boolean {
  const t = raw.trim().toLowerCase()
  if (!t) return defaultYes
  return t === "y" || t === "yes"
}

/**
 * Store GitHub App credentials (PEM + app/installation ids).
 * Does NOT switch runtime primary yet — config.github.auth stays `pat` unless user opts in.
 */
export async function runAuthGithub(): Promise<void> {
  const existing = tryLoadConfig()
  if (!existing) {
    throw new Error("no config — run `replaceme setup` first, then `replaceme auth-github`")
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stderr })
  try {
    console.log(`
replaceme auth-github — GitHub App credentials
──────────────────────────────────────────────
Stores App ID + installation ID in config.toml (non-secret).
Stores private key PEM at ${defaultPrivateKeyPath()} (mode 0600).

Runtime PR ops still use \`gh\` until you set [github] auth = "app" later.

Create an App (self-hosted / OSS):
  1. Open https://github.com/settings/apps/new
     or use the manifest: docs/github-app.manifest.json
  2. Permissions: Contents R/W, Pull requests R/W, Metadata R
  3. Generate a private key → download .pem
  4. Install the App on your target repo/org
  5. Copy App ID + Installation ID (install URL …/installations/ID)
`)

    const app_id = await ask(rl, "GitHub App ID", {
      default: existing.github.app_id ?? "",
      required: true,
    })
    const installation_id = await ask(rl, "Installation ID", {
      default: existing.github.installation_id ?? "",
      required: true,
    })

    const keyDefault = existing.github.private_key_path ?? defaultPrivateKeyPath()
    const keyRaw = await ask(rl, "Private key path (PEM will be written/kept here)", {
      default: keyDefault,
      required: true,
    })
    const finalKey = expandHome(keyRaw)

    let needPem = !fs.existsSync(finalKey)
    if (fs.existsSync(finalKey)) {
      const keep = yn(
        await ask(rl, `PEM exists at ${finalKey} — keep it? (Y/n)`, { default: "Y", required: false }),
        true,
      )
      needPem = !keep
    }

    if (needPem) {
      console.log(`
Paste the full PEM (including BEGIN/END lines).
End with a line containing only: END
`)
      const lines: string[] = []
      while (true) {
        const line = await rl.question("")
        if (line.trim() === "END") break
        lines.push(line)
      }
      const pem = lines.join("\n")
      writePrivateKeyPem(finalKey, pem)
      console.log(`wrote ${finalKey}`)
    }

    // Merge github section into config without clobbering other fields
    const input: ConfigInput = {
      site: existing.site,
      email: existing.email,
      operator_email: existing.operator_email,
      project: existing.project,
      repo: existing.repo,
      base_branch: existing.base_branch,
      opencode_bin: existing.opencode_bin,
      poll_interval_sec: existing.poll_interval_sec,
      plan_ai: existing.plan_ai,
      auto_plan_on_assign: existing.auto_plan_on_assign,
      run_tests: existing.run_tests,
      auto_review: existing.auto_review,
      identity: existing.identity,
      status: existing.status,
      github: {
        auth: "app",
        app_id,
        installation_id,
        private_key_path: finalKey,
        client_id: existing.github.client_id,
        app_slug: existing.github.app_slug,
      },
    }
    writeConfig(input)
    console.log(`config updated — github.auth=app (installation tokens primary)`)

    const doTest = yn(
      await ask(rl, "Mint installation token and list repos? (Y/n)", { default: "Y", required: false }),
      true,
    )
    if (doTest) {
      const appCfg: GitHubAppConfig = {
        app_id,
        installation_id,
        private_key_path: finalKey,
      }
      const tok = await createInstallationToken(appCfg)
      console.log(`token ok — expires ${tok.expires_at}`)
      const repos = await listInstallationRepos(tok.token)
      console.log(`installation repos (${repos.length}):`)
      for (const r of repos.slice(0, 15)) console.log(`  - ${r.full_name}`)
      if (repos.length === 0) {
        console.log("  (none — install the App on a repository)")
      }
    }

    console.log(`
done.

Push / PR / review now use installation tokens (github.auth=app).
Fallback anytime: set [github] auth = "pat" and use \`gh auth\`.

Doctor: pnpm replaceme doctor
`)
  } finally {
    rl.close()
  }
}

/** Non-interactive verify used by doctor. */
export async function verifyGithubAppFromConfig(): Promise<{
  ok: boolean
  detail: string
}> {
  const cfg = tryLoadConfig()
  if (!cfg?.github.app_id || !cfg.github.installation_id) {
    return { ok: false, detail: "app_id / installation_id not set — run `replaceme auth-github`" }
  }
  const appCfg: GitHubAppConfig = {
    app_id: cfg.github.app_id,
    installation_id: cfg.github.installation_id,
    private_key_path: cfg.github.private_key_path ?? resolvePrivateKeyPath({
      app_id: cfg.github.app_id,
      installation_id: cfg.github.installation_id,
      private_key_path: cfg.github.private_key_path,
    }),
  }
  try {
    const tok = await createInstallationToken(appCfg)
    const repos = await listInstallationRepos(tok.token)
    return {
      ok: true,
      detail: `App ${cfg.github.app_id} · install ${cfg.github.installation_id} · ${repos.length} repo(s) · auth=${cfg.github.auth}`,
    }
  } catch (e) {
    return { ok: false, detail: String(e instanceof Error ? e.message : e) }
  }
}

function expandHome(p: string): string {
  if (p.startsWith("~/")) return path.join(process.env.HOME ?? "", p.slice(2))
  if (p === "~") return process.env.HOME ?? p
  return path.resolve(p)
}

void loadConfig
void home