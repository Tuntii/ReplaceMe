import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { loadConfig, tryLoadConfig, writeConfig, type ConfigInput } from "../config/load.js"
import {
  createInstallationToken,
  defaultPrivateKeyPath,
  listAppInstallations,
  listInstallationRepos,
  type GitHubAppConfig,
} from "../github/app-auth.js"
import { OFFICIAL_GITHUB_APP, officialInstallUrl } from "../github/official-app.js"
import { ask, createRl, expandHome, ok, tip, warn, yn } from "./prompt.js"

/**
 * Connect this machine to the **official** ReplaceMe GitHub App.
 * Users install the public app; they do not create their own.
 */
export async function runAuthGithub(): Promise<void> {
  const existing = tryLoadConfig()
  if (!existing) {
    throw new Error("no config — run `replaceme setup` first, then `replaceme auth-github`")
  }

  const rl = createRl()
  try {
    console.log(`
replaceme auth-github — official App only
─────────────────────────────────────────
App:  ${OFFICIAL_GITHUB_APP.html_url}
      (everyone uses this App — do not create your own)

1. Install on your account/org + target repos:
   ${OFFICIAL_GITHUB_APP.install_url}
2. Operator machines need the official private key at:
   ${defaultPrivateKeyPath()}
   (never commit; only app operators hold the PEM)
`)

    if (await yn(rl, "Open install page?", true)) {
      try {
        spawnSync("xdg-open", [officialInstallUrl()], { stdio: "ignore" })
      } catch {
        tip(`Open: ${OFFICIAL_GITHUB_APP.install_url}`)
      }
    }

    const keyPath = path.resolve(
      expandHome(
        await ask(rl, "Private key PEM path (operator)", {
          default: existing.github.private_key_path ?? defaultPrivateKeyPath(),
        }),
      ),
    )

    if (!fs.existsSync(keyPath)) {
      warn(`missing PEM: ${keyPath}`)
      tip("Place the official App private key there (chmod 600), then re-run.")
    }

    let installation_id = existing.github.installation_id ?? ""
    if (fs.existsSync(keyPath)) {
      try {
        const installs = await listAppInstallations({
          app_id: OFFICIAL_GITHUB_APP.app_id,
          private_key_path: keyPath,
        })
        if (installs.length === 0) {
          warn("no installations — complete Install in the browser first")
        } else {
          console.log("  installations:")
          for (const i of installs) console.log(`    - ${i.id}  @${i.account}`)
          installation_id =
            installs.length === 1
              ? installs[0]!.id
              : await ask(rl, "Installation ID", {
                  default: installation_id || installs[0]!.id,
                  required: true,
                })
          if (installs.length === 1) ok(`installation ${installation_id} (@${installs[0]!.account})`)
        }
      } catch (e) {
        warn(String(e instanceof Error ? e.message : e))
      }
    }

    if (!installation_id) {
      installation_id = await ask(rl, "Installation ID", {
        default: existing.github.installation_id ?? "",
        required: true,
      })
    }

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
      status: existing.status,
      jira: existing.jira,
      github: {
        auth: "app",
        app_id: OFFICIAL_GITHUB_APP.app_id,
        client_id: OFFICIAL_GITHUB_APP.client_id,
        app_slug: OFFICIAL_GITHUB_APP.app_slug,
        installation_id,
        private_key_path: keyPath,
      },
    }
    writeConfig(input)
    ok("config: official App + installation_id (auth=app)")

    if (fs.existsSync(keyPath) && (await yn(rl, "Test installation token?", true))) {
      const appCfg: GitHubAppConfig = {
        app_id: OFFICIAL_GITHUB_APP.app_id,
        installation_id,
        private_key_path: keyPath,
      }
      const tok = await createInstallationToken(appCfg)
      ok(`token ok — expires ${tok.expires_at}`)
      const repos = await listInstallationRepos(tok.token)
      console.log(`  repos (${repos.length}):`)
      for (const r of repos.slice(0, 15)) console.log(`  - ${r.full_name}`)
    }

    console.log(`
done. PRs will be opened as ${OFFICIAL_GITHUB_APP.app_slug}[bot].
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
  if (!cfg?.github.installation_id) {
    return {
      ok: false,
      detail: `install ${OFFICIAL_GITHUB_APP.html_url} then set installation_id (replaceme auth-github)`,
    }
  }
  const appCfg: GitHubAppConfig = {
    app_id: OFFICIAL_GITHUB_APP.app_id,
    installation_id: cfg.github.installation_id,
    private_key_path: cfg.github.private_key_path ?? defaultPrivateKeyPath(),
  }
  try {
    const tok = await createInstallationToken(appCfg)
    const repos = await listInstallationRepos(tok.token)
    return {
      ok: true,
      detail: `official ${OFFICIAL_GITHUB_APP.app_slug} · install ${cfg.github.installation_id} · ${repos.length} repo(s) · auth=${cfg.github.auth}`,
    }
  } catch (e) {
    return { ok: false, detail: String(e instanceof Error ? e.message : e) }
  }
}

void loadConfig
