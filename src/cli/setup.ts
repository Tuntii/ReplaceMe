import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { configPath, tryLoadConfig, writeConfig, type Config, type ConfigInput } from "../config/load.js"
import {
  createInstallationToken,
  defaultPrivateKeyPath,
  listAppInstallations,
  listInstallationRepos,
  type GitHubAppConfig,
} from "../github/app-auth.js"
import { OFFICIAL_GITHUB_APP, officialInstallUrl } from "../github/official-app.js"
import { createJiraClient } from "../jira/session.js"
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
import { hasJiraToken, setJiraToken } from "../secrets/keychain.js"
import { home } from "../store/runs.js"
import { printDoctor, runDoctor } from "./doctor.js"
import { checkPrerequisites, printPrereqs } from "./prereq.js"
import {
  ask,
  banner,
  choose,
  createRl,
  expandHome,
  normalizeSite,
  ok,
  step,
  tip,
  warn,
  yn,
  type Rl,
} from "./prompt.js"

const TOTAL_STEPS = 8

/**
 * Full open-source onboarding wizard:
 * prerequisites → identity → workspace → Jira auth → GitHub App → policy → verify → next steps
 */
export async function runSetup(opts?: { cwd?: string }): Promise<void> {
  const cwd = opts?.cwd ?? process.cwd()
  const existing = tryLoadConfig()
  const rl = createRl()

  banner("ReplaceMe setup", [
    "Open-source task lifecycle teammate (self-hosted).",
    "",
    "  You approve the plan and merge the PR.",
    "  ReplaceMe implements, tests, opens the PR, and writes a review.",
    "",
    `  Config (no secrets):  ${configPath()}`,
    `  Secrets:              OS keychain + ~/.replaceme/*.pem`,
    "  Docs:                 docs/SETUP.md",
  ])

  if (existing) {
    tip("Existing config found — press Enter to keep bracketed defaults.")
  }

  try {
    // ── 1. Prerequisites ─────────────────────────────────────────────
    step(1, TOTAL_STEPS, "Prerequisites")
    tip("Need: Node 22+, git, gh, opencode on PATH")
    let prereqs = checkPrerequisites({ opencodeBin: existing?.opencode_bin ?? "opencode" })
    let { requiredFailed } = printPrereqs(prereqs)
    if (requiredFailed) {
      warn("Fix FAIL items, then re-run `replaceme setup`.")
      if (!(await yn(rl, "Continue anyway? (not recommended)", false))) {
        process.exitCode = 1
        return
      }
    } else {
      ok("environment looks ready")
    }

    // ── 2. Identity ──────────────────────────────────────────────────
    step(2, TOTAL_STEPS, "Identity model")
    tip("bot = dedicated Jira user + GitHub App (recommended for OSS)")
    tip("personal = dogfood as yourself (fine for a weekend)")
    const mode = (await choose(
      rl,
      "How will ReplaceMe run?",
      [
        {
          id: "bot",
          label: "bot teammate",
          hint: "assign tickets to a bot user; App opens PRs",
        },
        {
          id: "personal",
          label: "personal dogfood",
          hint: "your own Jira user + GitHub (quick start)",
        },
      ],
      existing?.identity.mode ?? "bot",
    )) as "bot" | "personal"

    const display_name = await ask(rl, "Display name on comments / reviews", {
      default: existing?.identity.display_name ?? "ReplaceMe",
    })

    // ── 3. Workspace ─────────────────────────────────────────────────
    step(3, TOTAL_STEPS, "Workspace")
    const site = normalizeSite(
      await ask(rl, "Jira Cloud site URL", {
        default: existing?.site ?? "https://yoursite.atlassian.net",
        required: true,
      }),
    )
    const project = (
      await ask(rl, "Jira project key (prefix of PROJ-123)", {
        default: existing?.project ?? "",
        required: true,
      })
    ).toUpperCase()

    const email = await ask(
      rl,
      mode === "bot" ? "Bot Atlassian email (assignee identity)" : "Your Atlassian email",
      { default: existing?.email ?? "", required: true },
    )

    let operator_email: string | undefined
    if (mode === "bot") {
      operator_email = await ask(rl, "Your email (human — posts rm approve)", {
        default: existing?.operator_email ?? "",
        required: true,
      })
      if (operator_email.toLowerCase() === email.toLowerCase()) {
        warn("operator_email == bot email — OK for solo dogfood only")
      }
    }

    const repoRaw = await ask(rl, "Absolute path to the git repo ReplaceMe will work in", {
      default: existing?.repo ?? cwd,
      required: true,
    })
    const repo = path.resolve(expandHome(repoRaw))
    if (!fs.existsSync(repo)) warn(`path does not exist yet: ${repo}`)
    else if (!fs.existsSync(path.join(repo, ".git"))) warn(`no .git under ${repo}`)
    else ok(`repo: ${repo}`)

    const base_branch = await ask(rl, "Base branch for worktrees / PRs", {
      default: existing?.base_branch ?? "main",
    })
    const in_review = await ask(rl, "Jira status name when PR is ready (exact match)", {
      default: existing?.status.in_review ?? "In Review",
    })
    tip("Must match a transition target on your board (e.g. In Review / Code Review)")

    const pollRaw = await ask(rl, "Poll interval (seconds)", {
      default: String(existing?.poll_interval_sec ?? 15),
    })
    const poll_interval_sec = Math.max(5, Number.parseInt(pollRaw, 10) || 15)
    const opencode_bin = await ask(rl, "OpenCode binary name/path", {
      default: existing?.opencode_bin ?? "opencode",
    })

    // re-check repo + opencode with chosen paths
    prereqs = checkPrerequisites({ opencodeBin: opencode_bin, repo })
    printPrereqs(prereqs.filter((p) => p.name === "repo" || p.name === "opencode"))

    // ── 4. Lifecycle policy ──────────────────────────────────────────
    step(4, TOTAL_STEPS, "Lifecycle policy")
    const plan_ai = await yn(rl, "OpenCode refines the plan against the repo?", existing?.plan_ai !== false)
    const auto_plan_on_assign = await yn(
      rl,
      "Auto-draft plan when a ticket is assigned to the bot?",
      existing?.auto_plan_on_assign !== false,
    )
    const run_tests = await yn(rl, "Run project tests after implement (before push)?", existing?.run_tests !== false)
    const auto_review = await yn(
      rl,
      "Post a human-style PR review after opening the PR?",
      existing?.auto_review !== false,
    )

    // Write base config early so auth steps can load it
    let input: ConfigInput = {
      site,
      email,
      operator_email: mode === "bot" ? operator_email : undefined,
      project,
      repo,
      base_branch,
      opencode_bin,
      poll_interval_sec,
      plan_ai,
      auto_plan_on_assign,
      run_tests,
      auto_review,
      identity: {
        display_name,
        mode,
        github_login: existing?.identity.github_login,
      },
      github: existing?.github ?? { auth: "app" },
      jira: existing?.jira ?? { auth: "token" },
      status: { in_review },
    }
    let cfg = writeConfig(input)
    fs.mkdirSync(home(), { recursive: true })
    ok(`wrote ${configPath()}`)

    // ── 5. Jira authentication ───────────────────────────────────────
    step(5, TOTAL_STEPS, "Jira authentication")
    tip("OAuth app = product-shaped (recommended). API token = quick dogfood.")
    const jiraMode = await choose(
      rl,
      "How should ReplaceMe talk to Jira?",
      [
        {
          id: "oauth",
          label: "OAuth 2.0 app (3LO)",
          hint: "authorize in browser — docs/jira-app-setup.md",
        },
        {
          id: "token",
          label: "API token",
          hint: "email + Atlassian API token in keychain",
        },
        {
          id: "skip",
          label: "Skip for now",
          hint: "configure later with replaceme auth-jira / auth",
        },
      ],
      existing?.jira.auth === "oauth" ? "oauth" : "token",
    )

    if (jiraMode === "oauth") {
      await wizardJiraOAuth(rl, cfg)
      cfg = tryLoadConfig() ?? cfg
    } else if (jiraMode === "token") {
      await wizardJiraToken(rl, email)
      input = {
        ...input,
        jira: { auth: "token", client_id: cfg.jira.client_id, cloud_id: cfg.jira.cloud_id },
      }
      cfg = writeConfig(input)
      if (await yn(rl, "Test Jira connection now?", true)) {
        await testJira(cfg)
      }
    } else {
      warn("Jira auth skipped — serve will fail until you run auth-jira or auth")
    }

    // ── 6. GitHub (official App only) ────────────────────────────────
    step(6, TOTAL_STEPS, "GitHub — install official ReplaceMe App")
    tip(`Everyone uses the same public App: ${OFFICIAL_GITHUB_APP.name}`)
    tip("Do NOT create your own GitHub App.")
    tip(`Install: ${OFFICIAL_GITHUB_APP.install_url}`)
    const ghMode = await choose(
      rl,
      "Connect GitHub",
      [
        {
          id: "app",
          label: "Install official ReplaceMe App",
          hint: `${OFFICIAL_GITHUB_APP.app_slug}[bot] opens PRs`,
        },
        {
          id: "pat",
          label: "Temporary: gh / PAT only",
          hint: "dev fallback — not for normal use",
        },
        {
          id: "skip",
          label: "Skip for now",
          hint: "replaceme auth-github later",
        },
      ],
      "app",
    )

    if (ghMode === "app") {
      await wizardOfficialGithubApp(rl, cfg)
      cfg = tryLoadConfig() ?? cfg
    } else if (ghMode === "pat") {
      input = {
        ...(tryLoadConfig() ?? input),
        github: {
          auth: "pat",
          app_id: OFFICIAL_GITHUB_APP.app_id,
          client_id: OFFICIAL_GITHUB_APP.client_id,
          app_slug: OFFICIAL_GITHUB_APP.app_slug,
          installation_id: tryLoadConfig()?.github.installation_id,
          private_key_path: tryLoadConfig()?.github.private_key_path,
        },
      }
      cfg = writeConfig(input)
      const gh = spawnSync("gh", ["api", "user", "-q", ".login"], { encoding: "utf8" })
      if (gh.status === 0) ok(`gh authenticated as @${gh.stdout.trim()} (PAT fallback)`)
      else warn("gh not authenticated — run: gh auth login")
    } else {
      warn("GitHub auth skipped")
    }

    // ── 7. Doctor ────────────────────────────────────────────────────
    step(7, TOTAL_STEPS, "Verify")
    if (await yn(rl, "Run replaceme doctor now?", true)) {
      const { checks, exitCode } = await runDoctor()
      printDoctor(checks)
      if (exitCode !== 0) warn("doctor reported FAIL items — fix before production use")
      else ok("doctor finished")
    }

    // ── 8. Done ──────────────────────────────────────────────────────
    step(8, TOTAL_STEPS, "You're ready")
    const final = tryLoadConfig()
    banner("Next steps", [
      "  1. Start the daemon (leave it running):",
      "",
      "       pnpm replaceme serve",
      "",
      "  2. In Jira, assign an issue to the bot user.",
      "  3. Human comments on the issue:",
      "",
      "       rm plan      (if auto_plan is off)",
      "       rm approve   → implement → test → PR → review",
      "",
      "  4. You merge the PR on GitHub.",
      "",
      `  Config:  ${configPath()}`,
      `  Jira:    ${final?.jira.auth ?? "?"}  ·  GitHub: ${final?.github.auth ?? "?"}`,
      "",
      "  Full guide: docs/SETUP.md",
      "  Re-check:   pnpm replaceme doctor",
    ])
  } finally {
    rl.close()
  }
}

// ── Jira helpers ───────────────────────────────────────────────────────

async function wizardJiraToken(rl: Rl, email: string): Promise<void> {
  tip(`Create an API token for ${email}:`)
  tip("https://id.atlassian.com/manage-profile/security/api-tokens")
  const had = await hasJiraToken()
  if (had) {
    if (await yn(rl, "API token already in keychain — keep it?", true)) {
      ok("kept existing Jira API token")
      return
    }
  }
  const token = await ask(rl, "Paste API token (not hidden)", { required: true })
  try {
    await setJiraToken(token)
    ok("token stored in OS keychain (service: replaceme)")
  } catch (e) {
    warn(String(e instanceof Error ? e.message : e))
    tip("fallback: export JIRA_API_TOKEN='…'")
    throw e
  }
}

async function wizardJiraOAuth(rl: Rl, cfg: Config): Promise<void> {
  tip("Create app: https://developer.atlassian.com/console/myapps/")
  tip("  → OAuth 2.0 integration")
  tip(`  → Callback: ${DEFAULT_REDIRECT_URI}`)
  tip(`  → Scopes:   ${JIRA_OAUTH_SCOPES}`)
  tip("Authorize while logged in as the bot Atlassian user.")

  const client_id = await ask(rl, "OAuth Client ID", {
    default: cfg.jira.client_id ?? "",
    required: true,
  })
  const secret = await ask(rl, "OAuth Client secret (keychain)", { required: true })
  await storeClientSecret(secret)
  ok("client secret stored")

  if (!(await yn(rl, "Open browser to authorize now?", true))) {
    warn("skipped browser auth — run `replaceme auth-jira` later")
    writeConfig({
      ...cfg,
      jira: { auth: "oauth", client_id, cloud_id: cfg.jira.cloud_id, redirect_uri: DEFAULT_REDIRECT_URI },
    })
    return
  }

  const tok = await runLocalOAuthLogin({ client_id })
  await storeOAuthSession(tok.access_token, tok.expires_in, tok.refresh_token)
  ok("access + refresh tokens stored")

  const resources = await listAccessibleResources(tok.access_token)
  console.log(`  accessible sites (${resources.length}):`)
  for (const r of resources) console.log(`    - ${r.name}  ${r.url}  (${r.id})`)

  const cloud_id =
    matchCloudId(resources, cfg.site) ??
    (await ask(rl, "cloud_id", { default: resources[0]?.id ?? "", required: true }))

  const client = jiraClient({
    site: cfg.site,
    apiBase: `https://api.atlassian.com/ex/jira/${cloud_id}`,
    auth: { kind: "bearer", accessToken: tok.access_token },
  })
  const issues = await client.myOpenIssues(cfg.project)
  ok(`Jira OAuth works — ${issues.length} open assigned issue(s) in ${cfg.project}`)

  writeConfig({
    ...cfg,
    jira: { auth: "oauth", client_id, cloud_id, redirect_uri: DEFAULT_REDIRECT_URI },
  })
}

async function testJira(cfg: Config): Promise<void> {
  try {
    const client = await createJiraClient(cfg)
    const issues = await client.myOpenIssues(cfg.project)
    ok(`Jira API — ${issues.length} open issue(s) assigned to current identity`)
    for (const t of issues.slice(0, 5)) console.log(`    - ${t.key}  ${t.summary}`)
  } catch (e) {
    warn(`Jira test failed: ${e instanceof Error ? e.message : e}`)
  }
}

// ── Official GitHub App only ───────────────────────────────────────────

async function wizardOfficialGithubApp(rl: Rl, cfg: Config): Promise<void> {
  const appId = OFFICIAL_GITHUB_APP.app_id
  const slug = OFFICIAL_GITHUB_APP.app_slug
  const keyPath = path.resolve(cfg.github.private_key_path ?? defaultPrivateKeyPath())

  tip(`App: ${OFFICIAL_GITHUB_APP.html_url}`)
  tip("1. Open the install page and grant access to the repos ReplaceMe will push to.")
  tip("2. This machine needs the official App private key (operator) at:")
  tip(`   ${keyPath}`)
  tip("   (shipped only to operators — never commit; env GITHUB_APP_PRIVATE_KEY also works later)")

  if (await yn(rl, "Open official install page in the browser?", true)) {
    try {
      spawnSync("xdg-open", [officialInstallUrl()], { stdio: "ignore" })
      ok(`opened ${OFFICIAL_GITHUB_APP.install_url}`)
    } catch {
      tip(`Open manually: ${OFFICIAL_GITHUB_APP.install_url}`)
    }
  }

  let installation_id = cfg.github.installation_id ?? ""

  // Auto-detect installations when operator PEM is present
  if (fs.existsSync(keyPath)) {
    ok(`found App private key at ${keyPath}`)
    try {
      const installs = await listAppInstallations({
        app_id: appId,
        private_key_path: keyPath,
      })
      if (installs.length === 0) {
        warn("App has no installations yet — finish Install in the browser, then continue")
        await ask(rl, "Press Enter after installing", { default: "", required: false })
        const again = await listAppInstallations({ app_id: appId, private_key_path: keyPath })
        if (again.length === 0) warn("still no installations")
        else {
          console.log("  installations:")
          for (const i of again) console.log(`    - ${i.id}  @${i.account}`)
          installation_id =
            again.length === 1
              ? again[0]!.id
              : await ask(rl, "Installation ID", {
                  default: again[0]?.id ?? "",
                  required: true,
                })
        }
      } else {
        console.log("  installations:")
        for (const i of installs) console.log(`    - ${i.id}  @${i.account}`)
        installation_id =
          installs.length === 1
            ? installs[0]!.id
            : await ask(rl, "Installation ID", {
                default: cfg.github.installation_id ?? installs[0]?.id ?? "",
                required: true,
              })
        if (installs.length === 1) ok(`using installation ${installation_id} (@${installs[0]!.account})`)
      }
    } catch (e) {
      warn(`could not list installations: ${e instanceof Error ? e.message : e}`)
    }
  } else {
    warn(`no private key at ${keyPath}`)
    tip("Operators: place the official App PEM there (mode 0600).")
    tip("Without it, installation tokens cannot be minted on this machine.")
  }

  if (!installation_id) {
    tip("Find Installation ID in the URL after install:")
    tip("  github.com/settings/installations/<ID>")
    tip("  or org → Settings → GitHub Apps → Configure → URL")
    installation_id = await ask(rl, "Installation ID", {
      default: cfg.github.installation_id ?? "",
      required: true,
    })
  }

  writeConfig({
    ...cfg,
    github: {
      auth: "app",
      app_id: appId,
      client_id: OFFICIAL_GITHUB_APP.client_id,
      app_slug: slug,
      installation_id,
      private_key_path: keyPath,
    },
  })
  ok(`github.auth=app · official app ${slug} · installation ${installation_id}`)

  if (fs.existsSync(keyPath) && (await yn(rl, "Test installation token + list repos?", true))) {
    try {
      const appCfg: GitHubAppConfig = {
        app_id: appId,
        installation_id,
        private_key_path: keyPath,
      }
      const tok = await createInstallationToken(appCfg)
      ok(`installation token ok (expires ${tok.expires_at})`)
      const repos = await listInstallationRepos(tok.token)
      console.log(`  repos (${repos.length}):`)
      for (const r of repos.slice(0, 12)) console.log(`    - ${r.full_name}`)
      if (repos.length === 0) warn("no repos visible — re-configure App install repository access")
    } catch (e) {
      warn(String(e instanceof Error ? e.message : e))
    }
  }
}
