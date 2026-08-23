import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { configPath, tryLoadConfig, writeConfig, type Config, type ConfigInput } from "../config/load.js"
import {
  createInstallationToken,
  defaultPrivateKeyPath,
  listAppInstallations,
  listInstallationRepos,
  readPrivateKeyPem,
  writePrivateKeyPem,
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
import { ensureWorkspace, managedRepoPath, parseGithubRepo } from "../git/workspace.js"
import { getInstallationAccessToken } from "../github/runtime.js"
import { hasJiraToken, setJiraToken } from "../secrets/keychain.js"
import { home } from "../store/runs.js"
import {
  hasOpencodeCredentials,
  listOpencodeCredentials,
  listOpencodeModels,
  opencodeAuthPath,
  runOpencodeAuthLogin,
} from "../worker/opencode-auth.js"
import { printDoctor, runDoctor } from "./doctor.js"
import { checkPrerequisites, printPrereqs } from "./prereq.js"
import {
  ask,
  askNav,
  askSecret,
  askSecretNav,
  BACK,
  banner,
  choose,
  chooseNav,
  createRl,
  expandHome,
  isBack,
  multiChoose,
  multiChooseNav,
  normalizeSite,
  ok,
  outro,
  step,
  tip,
  warn,
  yn,
  ynNav,
  type Rl,
} from "./prompt.js"

const TOTAL_STEPS = 9
type StepResult = "next" | "back" | "abort"

type Draft = {
  mode: "bot" | "personal"
  display_name: string
  site: string
  project: string
  email: string
  operator_email?: string
  github_repos: string[]
  github_repo: string
  repo: string
  base_branch: string
  in_review: string
  poll_interval_sec: number
  opencode_bin: string
  opencode_model?: string
  plan_ai: boolean
  auto_plan_on_assign: boolean
  run_tests: boolean
  auto_review: boolean
  jiraMode: "oauth" | "token" | "skip"
  ghMode: "app" | "pat" | "skip"
}

/**
 * Full open-source onboarding wizard (Clack TUI).
 * ↑↓ select · space multi-select · type `back` / pick ← Back to previous step.
 */
export async function runSetup(opts?: { cwd?: string }): Promise<void> {
  void opts
  const existing = tryLoadConfig()
  const rl = createRl()

  banner("ReplaceMe setup", [
    "Open-source task lifecycle teammate (self-hosted).",
    "You approve the plan and merge the PR.",
    "",
    "Navigation:  ← Back in menus  ·  type back / .. in text fields",
    "Multi-select: space toggles · enter confirms",
    "",
    `Config: ${configPath()}`,
    "Secrets: OS keychain + ~/.replaceme/*.pem",
  ])

  if (existing) tip("Existing config found — defaults pre-filled.")

  const d: Draft = {
    mode: existing?.identity.mode ?? "bot",
    display_name: existing?.identity.display_name ?? "ReplaceMe",
    site: existing?.site ?? "https://yoursite.atlassian.net",
    project: existing?.project ?? "",
    email: existing?.email ?? "",
    operator_email: existing?.operator_email,
    github_repos: [
      ...new Set([
        ...(existing?.github_repos ?? []),
        ...(existing?.github_repo ? [existing.github_repo] : []),
      ]),
    ],
    github_repo: existing?.github_repo ?? "",
    repo: existing?.repo ?? "",
    base_branch: existing?.base_branch ?? "main",
    in_review: existing?.status.in_review ?? "In Review",
    poll_interval_sec: existing?.poll_interval_sec ?? 15,
    opencode_bin: existing?.opencode_bin ?? "opencode",
    opencode_model: existing?.opencode_model,
    plan_ai: existing?.plan_ai !== false,
    auto_plan_on_assign: existing?.auto_plan_on_assign !== false,
    run_tests: existing?.run_tests !== false,
    auto_review: existing?.auto_review !== false,
    jiraMode: existing?.jira.auth === "oauth" ? "oauth" : "token",
    ghMode: "app",
  }

  let i = 1
  try {
    while (i >= 1 && i <= TOTAL_STEPS) {
      let r: StepResult
      switch (i) {
        case 1:
          r = await stepPrereqs(rl, d)
          break
        case 2:
          r = await stepIdentity(rl, d, existing)
          break
        case 3:
          r = await stepWorkspace(rl, d, existing)
          break
        case 4:
          r = await stepOpencode(rl, d, existing)
          break
        case 5:
          r = await stepPolicy(rl, d)
          break
        case 6:
          r = await stepJira(rl, d, existing)
          break
        case 7:
          r = await stepGithub(rl, d)
          break
        case 8:
          r = await stepVerify(rl)
          break
        case 9:
          r = await stepDone()
          break
        default:
          r = "next"
      }
      if (r === "abort") {
        process.exitCode = 1
        return
      }
      if (r === "back") {
        if (i <= 1) tip("Already on the first step.")
        else {
          i--
          tip(`Back → step ${i}/${TOTAL_STEPS}`)
        }
        continue
      }
      i++
    }
  } finally {
    rl.close()
  }
}

async function stepPrereqs(rl: Rl, d: Draft): Promise<StepResult> {
  step(1, TOTAL_STEPS, "Prerequisites")
  tip("Need: Node 22+, git, gh, OpenCode on PATH · https://opencode.ai")
  const prereqs = checkPrerequisites({ opencodeBin: d.opencode_bin })
  const { requiredFailed } = printPrereqs(prereqs)
  if (requiredFailed) {
    warn("Fix FAIL items, then re-run setup — or continue anyway.")
    const cont = await ynNav(rl, "Continue anyway? (not recommended)", false)
    if (isBack(cont)) return "back"
    if (!cont) return "abort"
  } else ok("environment looks ready")
  return "next"
}

async function stepIdentity(rl: Rl, d: Draft, existing: Config | undefined): Promise<StepResult> {
  step(2, TOTAL_STEPS, "Identity model")
  tip("bot = dedicated Jira identity + GitHub App · personal = dogfood as yourself")
  const mode = await chooseNav(rl, "How will ReplaceMe run?", [
    { id: "bot", label: "bot teammate", hint: "assign tickets to bot; App opens PRs" },
    { id: "personal", label: "personal dogfood", hint: "your Jira user (quick start)" },
  ], d.mode)
  if (isBack(mode)) return "back"
  d.mode = mode as "bot" | "personal"

  const name = await askNav(rl, "Display name on comments / reviews", {
    default: d.display_name || existing?.identity.display_name || "ReplaceMe",
  })
  if (isBack(name)) return "back"
  d.display_name = name
  return "next"
}

async function stepWorkspace(rl: Rl, d: Draft, existing: Config | undefined): Promise<StepResult> {
  step(3, TOTAL_STEPS, "Workspace")
  tip("No free-form paths — GitHub owner/name allowlist only.")

  const siteRaw = await askNav(rl, "Jira Cloud site URL", {
    default: d.site || existing?.site || "https://yoursite.atlassian.net",
    required: true,
  })
  if (isBack(siteRaw)) return "back"
  d.site = normalizeSite(siteRaw)

  const project = await askNav(rl, "Jira project key (e.g. SEM)", {
    default: d.project || existing?.project || "",
    required: true,
  })
  if (isBack(project)) return "back"
  d.project = project.toUpperCase()

  const email = await askNav(
    rl,
    d.mode === "bot" ? "Bot Atlassian email (assignee identity)" : "Your Atlassian email",
    { default: d.email || existing?.email || "", required: true },
  )
  if (isBack(email)) return "back"
  d.email = email

  if (d.mode === "bot") {
    const op = await askNav(rl, "Your email (human — posts rpm approve)", {
      default: d.operator_email || existing?.operator_email || "",
      required: true,
    })
    if (isBack(op)) return "back"
    d.operator_email = op
    if (op.toLowerCase() === d.email.toLowerCase()) {
      warn("operator_email == bot email — OK for solo dogfood only")
    }
  } else {
    d.operator_email = undefined
  }

  for (;;) {
    const raw = await askNav(rl, "GitHub repos (owner/name, comma-separated)", {
      default: d.github_repos.join(", ") || "",
      required: true,
      placeholder: "org/frontend, org/backend",
    })
    if (isBack(raw)) return "back"
    try {
      let repos = raw
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => parseGithubRepo(s).full)
      repos = [...new Set(repos)]
      if (!repos.length) throw new Error("need at least one owner/name")
      if (repos.length > 1) {
        const picked = await multiChooseNav(
          rl,
          "Confirm allowlist",
          repos.map((r) => ({ id: r, label: r, hint: "in allowlist" })),
          { defaultIds: repos, required: true },
        )
        if (isBack(picked)) return "back"
        repos = picked
      }
      d.github_repos = repos
      d.github_repo = repos[0]!
      d.repo = managedRepoPath(d.github_repo)
      ok(`primary: ${d.github_repo}`)
      if (repos.length > 1) ok(`also: ${repos.slice(1).join(", ")}`)
      ok(`managed path: ${d.repo}`)
      break
    } catch (e) {
      warn(String(e instanceof Error ? e.message : e))
    }
  }

  const base = await askNav(rl, "Base branch for worktrees / PRs", {
    default: d.base_branch || "main",
  })
  if (isBack(base)) return "back"
  d.base_branch = base

  const inReview = await askNav(rl, "Jira status when PR ready (exact name)", {
    default: d.in_review || "In Review",
  })
  if (isBack(inReview)) return "back"
  d.in_review = inReview

  const pollRaw = await askNav(rl, "Poll interval (seconds)", {
    default: String(d.poll_interval_sec || 15),
  })
  if (isBack(pollRaw)) return "back"
  d.poll_interval_sec = Math.max(5, Number.parseInt(pollRaw, 10) || 15)
  return "next"
}

async function stepOpencode(rl: Rl, d: Draft, existing: Config | undefined): Promise<StepResult> {
  step(4, TOTAL_STEPS, "OpenCode worker")
  tip("Headless: opencode run --auto  ·  not ACP")
  const bin = await askNav(rl, "OpenCode binary name/path", {
    default: d.opencode_bin || existing?.opencode_bin || "opencode",
  })
  if (isBack(bin)) return "back"
  d.opencode_bin = bin
  printPrereqs(checkPrerequisites({ opencodeBin: bin, repo: d.repo }).filter((p) => p.name === "opencode"))

  const model = await wizardOpencode(rl, bin, d.opencode_model ?? existing?.opencode_model)
  if (isBack(model)) return "back"
  d.opencode_model = model === null ? undefined : model
  return "next"
}

async function stepPolicy(rl: Rl, d: Draft): Promise<StepResult> {
  step(5, TOTAL_STEPS, "Lifecycle policy")
  tip("Space = toggle · then Continue / ← Back")
  const lifeDefaults = [
    ...(d.plan_ai ? ["plan_ai"] : []),
    ...(d.auto_plan_on_assign ? ["auto_plan"] : []),
    ...(d.run_tests ? ["tests"] : []),
    ...(d.auto_review ? ["review"] : []),
  ]
  const life = await multiChooseNav(
    rl,
    "Enable which automation flags?",
    [
      { id: "plan_ai", label: "Plan AI", hint: "OpenCode refines plan" },
      { id: "auto_plan", label: "Auto-plan on assign", hint: "draft when assigned" },
      { id: "tests", label: "Run tests", hint: "before push" },
      { id: "review", label: "Auto PR review", hint: "comment after PR" },
    ],
    {
      defaultIds: lifeDefaults.length ? lifeDefaults : ["plan_ai", "auto_plan", "tests", "review"],
      required: false,
    },
  )
  if (isBack(life)) return "back"
  d.plan_ai = life.includes("plan_ai")
  d.auto_plan_on_assign = life.includes("auto_plan")
  d.run_tests = life.includes("tests")
  d.auto_review = life.includes("review")
  ok(
    `flags: plan_ai=${d.plan_ai} auto_plan=${d.auto_plan_on_assign} tests=${d.run_tests} review=${d.auto_review}`,
  )

  // Persist draft so auth helpers can load config
  writeConfig(draftToInput(d, tryLoadConfig() ?? undefined))
  fs.mkdirSync(home(), { recursive: true })
  ok(`wrote ${configPath()}`)
  return "next"
}

async function stepJira(rl: Rl, d: Draft, existing: Config | undefined): Promise<StepResult> {
  step(6, TOTAL_STEPS, "Jira authentication")
  tip("OAuth = product-shaped · API token = quick dogfood")
  const jiraMode = await chooseNav(
    rl,
    "How should ReplaceMe talk to Jira?",
    [
      { id: "oauth", label: "OAuth 2.0 app (3LO)", hint: "docs/jira-app-setup.md" },
      { id: "token", label: "API token", hint: "email + token in keychain" },
      { id: "skip", label: "Skip for now", hint: "replaceme auth-jira later" },
    ],
    d.jiraMode === "oauth" || existing?.jira.auth === "oauth" ? "oauth" : "token",
  )
  if (isBack(jiraMode)) return "back"
  d.jiraMode = jiraMode as Draft["jiraMode"]

  let cfg = tryLoadConfig() ?? writeConfig(draftToInput(d))
  if (d.jiraMode === "oauth") {
    const okAuth = await wizardJiraOAuth(rl, cfg)
    if (isBack(okAuth)) return "back"
    cfg = tryLoadConfig() ?? cfg
  } else if (d.jiraMode === "token") {
    const tok = await wizardJiraToken(rl, d.email)
    if (isBack(tok)) return "back"
    writeConfig({
      ...draftToInput(d, cfg),
      jira: { auth: "token", client_id: cfg.jira.client_id, cloud_id: cfg.jira.cloud_id },
    })
    const test = await ynNav(rl, "Test Jira connection now?", true)
    if (isBack(test)) return "back"
    if (test) await testJira(tryLoadConfig() ?? cfg)
  } else {
    warn("Jira auth skipped — serve needs auth-jira or auth later")
  }
  return "next"
}

async function stepGithub(rl: Rl, d: Draft): Promise<StepResult> {
  step(7, TOTAL_STEPS, "GitHub — official ReplaceMe App")
  tip(`App: ${OFFICIAL_GITHUB_APP.name} · ${OFFICIAL_GITHUB_APP.install_url}`)
  tip("Do NOT create your own GitHub App.")
  const ghMode = await chooseNav(
    rl,
    "Connect GitHub",
    [
      {
        id: "app",
        label: "Install official ReplaceMe App",
        hint: `${OFFICIAL_GITHUB_APP.app_slug}[bot] opens PRs`,
      },
      { id: "pat", label: "Temporary: gh / PAT only", hint: "dev fallback" },
      { id: "skip", label: "Skip for now", hint: "replaceme auth-github later" },
    ],
    d.ghMode,
  )
  if (isBack(ghMode)) return "back"
  d.ghMode = ghMode as Draft["ghMode"]

  let cfg = tryLoadConfig() ?? writeConfig(draftToInput(d))
  if (d.ghMode === "app") {
    const g = await wizardOfficialGithubApp(rl, cfg)
    if (isBack(g)) return "back"
    cfg = tryLoadConfig() ?? cfg
  } else if (d.ghMode === "pat") {
    writeConfig({
      ...draftToInput(d, cfg),
      github: {
        auth: "pat",
        app_id: OFFICIAL_GITHUB_APP.app_id,
        client_id: OFFICIAL_GITHUB_APP.client_id,
        app_slug: OFFICIAL_GITHUB_APP.app_slug,
        installation_id: cfg.github.installation_id,
        private_key_path: cfg.github.private_key_path,
      },
    })
    const gh = spawnSync("gh", ["api", "user", "-q", ".login"], { encoding: "utf8" })
    if (gh.status === 0) ok(`gh authenticated as @${gh.stdout.trim()} (PAT fallback)`)
    else warn("gh not authenticated — run: gh auth login")
  } else {
    warn("GitHub auth skipped")
  }

  cfg = tryLoadConfig() ?? cfg
  if (cfg.github_repo) {
    tip(`Ensuring workspace clone for ${cfg.github_repo}…`)
    try {
      let token: string | undefined
      if (cfg.github.auth === "app" && cfg.github.installation_id) {
        try {
          token = await getInstallationAccessToken(cfg)
        } catch {
          /* public clone */
        }
      }
      const ws = ensureWorkspace(cfg, { token })
      if (ws.cloned) ok(`cloned → ${ws.path}`)
      else ok(`workspace ready → ${ws.path}`)
      if (cfg.repo !== ws.path) {
        writeConfig({ ...cfg, github_repo: cfg.github_repo, github_repos: cfg.github_repos, repo: ws.path })
      }
    } catch (e) {
      warn(String(e instanceof Error ? e.message : e))
      tip("Fix GitHub App access, then: pnpm replaceme config")
    }
  }
  return "next"
}

async function stepVerify(rl: Rl): Promise<StepResult> {
  step(8, TOTAL_STEPS, "Verify")
  const run = await ynNav(rl, "Run replaceme doctor now?", true)
  if (isBack(run)) return "back"
  if (run) {
    const { checks, exitCode } = await runDoctor()
    printDoctor(checks)
    if (exitCode !== 0) warn("doctor reported FAIL items — fix before production use")
    else ok("doctor finished")
  }
  return "next"
}

async function stepDone(): Promise<StepResult> {
  step(9, TOTAL_STEPS, "You're ready")
  const final = tryLoadConfig()
  banner("Next steps", [
    "1. pnpm replaceme serve",
    "2. Assign a Jira issue to the bot",
    "3. rpm plan → rpm approve (merge stays human)",
    "4. pnpm replaceme config  (model / flags TUI)",
    "",
    `Config:   ${configPath()}`,
    `Jira:     ${final?.jira.auth ?? "?"}  ·  GitHub: ${final?.github.auth ?? "?"}`,
    `OpenCode: ${final?.opencode_model ?? "(default model)"}`,
    `Repos:    ${(final?.github_repos?.length ? final.github_repos : final?.github_repo ? [final.github_repo] : []).join(", ") || "—"}`,
  ])
  outro("Setup complete — happy shipping.")
  return "next"
}

function draftToInput(d: Draft, existing?: Config): ConfigInput {
  return {
    // Base on the whole existing config so keys the wizard does not ask about
    // survive a re-run; the wizard's own answers override below.
    ...(existing ?? {}),
    site: d.site,
    email: d.email,
    operator_email: d.mode === "bot" ? d.operator_email : undefined,
    project: d.project,
    github_repo: d.github_repo,
    github_repos: d.github_repos,
    repo: d.repo || managedRepoPath(d.github_repo || "org/repo"),
    base_branch: d.base_branch,
    opencode_bin: d.opencode_bin,
    opencode_model: d.opencode_model,
    poll_interval_sec: d.poll_interval_sec,
    plan_ai: d.plan_ai,
    auto_plan_on_assign: d.auto_plan_on_assign,
    run_tests: d.run_tests,
    auto_review: d.auto_review,
    identity: {
      display_name: d.display_name,
      mode: d.mode,
      github_login: existing?.identity.github_login,
    },
    github: existing?.github ?? { auth: "app" },
    jira: existing?.jira ?? { auth: "token" },
    status: {
      in_progress: existing?.status.in_progress ?? "In Progress",
      in_review: d.in_review,
      blocked: existing?.status.blocked ?? "Blocked",
    },
  }
}

// ── OpenCode worker helpers ────────────────────────────────────────────

/**
 * Ensure provider credentials exist, then pick `provider/model`.
 * Returns BACK, or string model, or null to clear pin.
 */
async function wizardOpencode(
  rl: Rl,
  bin: string,
  existingModel: string | undefined,
): Promise<typeof BACK | string | null> {
  tip(`Credentials live in OpenCode, not ReplaceMe: ${opencodeAuthPath()}`)
  tip("Common providers: Anthropic, OpenAI, Google, xAI, DeepSeek, OpenCode free tier…")

  let creds = listOpencodeCredentials()
  if (creds.length > 0) {
    ok(`found ${creds.length} provider credential(s): ${creds.map((c) => c.provider).join(", ")}`)
  } else {
    warn("no OpenCode provider credentials yet — plan/implement will fail without them")
  }

  const doLogin = await ynNav(rl, "Run `opencode auth login` now?", creds.length === 0)
  if (isBack(doLogin)) return BACK
  if (doLogin) {
    tip("OpenCode TUI opens — pick a provider and paste API key / complete OAuth.")
    const login = runOpencodeAuthLogin(bin)
    if (login.ok) ok(login.detail)
    else warn(login.detail)
    creds = listOpencodeCredentials()
    if (creds.length > 0) {
      ok(`providers: ${creds.map((c) => `${c.provider}(${c.type})`).join(", ")}`)
    } else if (!hasOpencodeCredentials()) {
      warn("still no credentials — run later: opencode auth login")
    }
  }

  const providers = creds.map((c) => c.provider)
  const models = listOpencodeModels(bin, {
    credentialProviders: providers.length ? providers : undefined,
  })
  tip("Model format: provider/model  (e.g. xai/grok-4.5)")

  const modelChoice = await chooseNav(
    rl,
    "Which model should ReplaceMe use for plan + implement?",
    [
      {
        id: "keep",
        label: existingModel ? `keep ${existingModel}` : "OpenCode default (no pin)",
        hint: existingModel ? "from existing config" : "opencode picks its default",
      },
      {
        id: "pick",
        label: "pick from list",
        hint: models.length ? `${models.length} models` : "may be empty",
      },
      { id: "type", label: "type provider/model", hint: "e.g. deepseek/deepseek-chat" },
      { id: "default", label: "clear pin (OpenCode default)", hint: "remove opencode_model" },
    ],
    existingModel ? "keep" : models.length ? "pick" : "type",
  )
  if (isBack(modelChoice)) return BACK

  if (modelChoice === "keep") {
    if (existingModel) ok(`model: ${existingModel}`)
    else ok("model: OpenCode default")
    return existingModel ?? null
  }
  if (modelChoice === "default") {
    ok("model: OpenCode default (no pin)")
    return null
  }
  if (modelChoice === "pick" && models.length > 0) {
    const options = models.slice(0, 40).map((m) => ({
      id: m,
      label: m,
      hint: existingModel === m ? "current" : "",
    }))
    const picked = await chooseNav(rl, "Model", options, existingModel ?? models[0]!)
    if (isBack(picked)) return BACK
    ok(`model: ${picked}`)
    return picked
  }

  const typed = await askNav(rl, "Model (provider/model, empty = default)", {
    default: existingModel ?? "",
    required: false,
  })
  if (isBack(typed)) return BACK
  const model = typed.trim() || null
  if (model) ok(`model: ${model}`)
  else ok("model: OpenCode default")
  return model
}

// ── Jira helpers ───────────────────────────────────────────────────────

async function wizardJiraToken(rl: Rl, email: string): Promise<typeof BACK | void> {
  tip(`Create an API token for ${email}:`)
  tip("https://id.atlassian.com/manage-profile/security/api-tokens")
  const had = await hasJiraToken()
  if (had) {
    const keep = await ynNav(rl, "API token already in keychain — keep it?", true)
    if (isBack(keep)) return BACK
    if (keep) {
      ok("kept existing Jira API token")
      return
    }
  }
  const token = await askSecretNav(rl, "Paste Jira API token (masked)", { required: true })
  if (isBack(token)) return BACK
  try {
    await setJiraToken(token)
    ok("token stored in OS keychain (service: replaceme)")
  } catch (e) {
    warn(String(e instanceof Error ? e.message : e))
    tip("fallback: export JIRA_API_TOKEN='…'")
    throw e
  }
}

async function wizardJiraOAuth(rl: Rl, cfg: Config): Promise<typeof BACK | void> {
  tip("Create app: https://developer.atlassian.com/console/myapps/")
  tip("  → OAuth 2.0 integration")
  tip(`  → Callback: ${DEFAULT_REDIRECT_URI}`)
  tip(`  → Scopes:   ${JIRA_OAUTH_SCOPES}`)
  tip("Authorize while logged in as the bot Atlassian user.")

  const client_id = await askNav(rl, "OAuth Client ID", {
    default: cfg.jira.client_id ?? "",
    required: true,
  })
  if (isBack(client_id)) return BACK
  const secret = await askSecretNav(rl, "OAuth Client secret (keychain, masked)", {
    required: true,
  })
  if (isBack(secret)) return BACK
  await storeClientSecret(secret)
  ok("client secret stored")

  const open = await ynNav(rl, "Open browser to authorize now?", true)
  if (isBack(open)) return BACK
  if (!open) {
    warn("skipped browser auth — run `replaceme auth-jira` later")
    writeConfig({
      ...cfg,
      jira: {
        auth: "oauth",
        client_id,
        cloud_id: cfg.jira.cloud_id,
        redirect_uri: DEFAULT_REDIRECT_URI,
      },
    })
    return
  }

  const tok = await runLocalOAuthLogin({ client_id })
  await storeOAuthSession(tok.access_token, tok.expires_in, tok.refresh_token)
  ok("access + refresh tokens stored")

  const resources = await listAccessibleResources(tok.access_token)
  tip(`accessible sites (${resources.length}):`)
  for (const r of resources) tip(`  - ${r.name}  ${r.url}  (${r.id})`)

  const cloud_id =
    matchCloudId(resources, cfg.site) ??
    (await askNav(rl, "cloud_id", { default: resources[0]?.id ?? "", required: true }))
  if (isBack(cloud_id)) return BACK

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

// ── Official GitHub App only (no PAT) ──────────────────────────────────

/**
 * Local serve needs the official App **private key** to mint installation tokens
 * and push as replacemebott[bot]. Install alone is not enough.
 */
async function wizardOfficialGithubApp(rl: Rl, cfg: Config): Promise<typeof BACK | void> {
  const appId = OFFICIAL_GITHUB_APP.app_id
  const slug = OFFICIAL_GITHUB_APP.app_slug
  const keyPath = path.resolve(cfg.github.private_key_path ?? defaultPrivateKeyPath())

  tip(`App: ${OFFICIAL_GITHUB_APP.html_url}`)
  tip("1) Install App on your org/repos (browser).")
  tip("2) Put the official App private key on this machine (PEM) — required for bot PRs.")
  tip(`   Default path: ${keyPath}`)

  const open = await ynNav(rl, "Open install page in the browser?", true)
  if (isBack(open)) return BACK
  if (open) {
    try {
      spawnSync("xdg-open", [officialInstallUrl()], { stdio: "ignore" })
      ok(`opened ${OFFICIAL_GITHUB_APP.install_url}`)
    } catch {
      tip(`Open manually: ${OFFICIAL_GITHUB_APP.install_url}`)
    }
  }

  const wait = await askNav(rl, "Press Enter after Install finishes (or type back)", {
    default: "",
    required: false,
  })
  if (isBack(wait)) return BACK

  // ── Ensure PEM (path or paste) — no PAT path ──
  const pemReady = await ensureOfficialAppPem(rl, keyPath)
  if (isBack(pemReady)) return BACK
  if (!pemReady) {
    warn("Cannot continue without the official App PEM — re-run setup when you have it.")
    return BACK
  }

  ok(`App private key ready at ${keyPath}`)
  let installation_id = cfg.github.installation_id ?? ""

  try {
    const installs = await listAppInstallations({
      app_id: appId,
      private_key_path: keyPath,
    })
    if (installs.length === 0) {
      warn("PEM OK but no installations yet — finish browser Install, then continue")
      const againWait = await askNav(rl, "Press Enter after Install", {
        default: "",
        required: false,
      })
      if (isBack(againWait)) return BACK
      const again = await listAppInstallations({ app_id: appId, private_key_path: keyPath })
      if (again.length === 1) {
        installation_id = again[0]!.id
        ok(`installation ${installation_id} (@${again[0]!.account})`)
      } else if (again.length > 1) {
        const pick = await chooseNav(
          rl,
          "Which installation?",
          again.map((i) => ({ id: i.id, label: `@${i.account}`, hint: `id ${i.id}` })),
          again[0]!.id,
        )
        if (isBack(pick)) return BACK
        installation_id = pick
      } else {
        warn("still no installations")
      }
    } else if (installs.length === 1) {
      installation_id = installs[0]!.id
      ok(`installation ${installation_id} (@${installs[0]!.account})`)
    } else {
      const pick = await chooseNav(
        rl,
        "Which installation?",
        installs.map((i) => ({ id: i.id, label: `@${i.account}`, hint: `id ${i.id}` })),
        cfg.github.installation_id ?? installs[0]!.id,
      )
      if (isBack(pick)) return BACK
      installation_id = pick
    }
  } catch (e) {
    warn(`could not list installations: ${e instanceof Error ? e.message : e}`)
  }

  if (!installation_id) {
    tip("Paste the number from: github.com/settings/installations/<ID>")
    const id = await askNav(rl, "Installation ID", {
      default: cfg.github.installation_id ?? "",
      required: true,
    })
    if (isBack(id)) return BACK
    installation_id = id.trim()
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
  ok(`github.auth=app · ${slug}[bot] · installation ${installation_id}`)

  const test = await ynNav(rl, "Test installation token + list repos?", true)
  if (isBack(test)) return BACK
  if (test) {
    try {
      const appCfg: GitHubAppConfig = {
        app_id: appId,
        installation_id,
        private_key_path: keyPath,
      }
      const tok = await createInstallationToken(appCfg)
      ok(`installation token ok (expires ${tok.expires_at})`)
      const repos = await listInstallationRepos(tok.token)
      tip(`repos (${repos.length}):`)
      for (const r of repos.slice(0, 12)) tip(`  - ${r.full_name}`)
      if (repos.length === 0) warn("no repos visible — re-configure App repository access")
    } catch (e) {
      warn(String(e instanceof Error ? e.message : e))
    }
  }
}

/** Ensure official App PEM exists at keyPath. Returns true if ready, BACK, or false if failed. */
async function ensureOfficialAppPem(
  rl: Rl,
  keyPath: string,
): Promise<typeof BACK | boolean> {
  if (fs.existsSync(keyPath)) {
    try {
      readPrivateKeyPem(keyPath)
      return true
    } catch (e) {
      warn(String(e instanceof Error ? e.message : e))
    }
  }

  tip("The PEM is the private key of the ReplaceMe GitHub App (created in GitHub App settings).")
  tip("It is NOT downloaded when you only click Install on an org.")
  tip("If you own the App: GitHub → Settings → Developer settings → GitHub Apps → replacemebott → Private keys → generate/download.")

  for (;;) {
    const how = await chooseNav(rl, "Provide the official App private key", [
      {
        id: "file",
        label: "Path to .pem file",
        hint: "copy from another machine / download",
      },
      {
        id: "paste",
        label: "Paste PEM contents",
        hint: "BEGIN … PRIVATE KEY block",
      },
    ])
    if (isBack(how)) return BACK

    if (how === "file") {
      const pemPath = await askNav(rl, "Path to .pem file", {
        default: keyPath,
        required: true,
        placeholder: "~/Downloads/replacemebott.private-key.pem",
      })
      if (isBack(pemPath)) return BACK
      const resolved = path.resolve(expandHome(pemPath))
      if (!fs.existsSync(resolved)) {
        warn(`file not found: ${resolved}`)
        continue
      }
      try {
        const pem = fs.readFileSync(resolved, "utf8")
        writePrivateKeyPem(keyPath, pem)
        ok(`saved PEM → ${keyPath} (0600)`)
        return true
      } catch (e) {
        warn(String(e instanceof Error ? e.message : e))
        continue
      }
    }

    // paste
    tip("Paste the full key including -----BEGIN … PRIVATE KEY----- lines.")
    tip("When done, enter a single line: END")
    const lines: string[] = []
    for (;;) {
      const line = await ask(rl, lines.length === 0 ? "PEM line (or END)" : "…", {
        default: "",
        required: false,
      })
      if (line.trim().toUpperCase() === "END") break
      if (line.trim().toLowerCase() === "back" || line.trim() === "..") return BACK
      lines.push(line)
    }
    const pem = lines.join("\n")
    try {
      writePrivateKeyPem(keyPath, pem)
      ok(`saved PEM → ${keyPath} (0600)`)
      return true
    } catch (e) {
      warn(String(e instanceof Error ? e.message : e))
    }
  }
}
