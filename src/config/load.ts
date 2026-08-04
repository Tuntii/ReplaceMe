import fs from "node:fs"
import path from "node:path"
import { parse } from "smol-toml"
import { z } from "zod"
import { home } from "../store/runs.js"

const ConfigZ = z.object({
  site: z.string().url(),
  /** Jira API user — prefer a dedicated bot account */
  email: z.string().email(),
  /**
   * Who may post rm commands. Defaults to `email`.
   * In bot mode set this to the human operator while `email` is the bot.
   */
  operator_email: z.string().email().optional(),
  project: z.string(),
  repo: z.string(),
  base_branch: z.string().default("main"),
  opencode_bin: z.string().default("opencode"),
  /** seconds between Jira comment polls (serve) */
  poll_interval_sec: z.number().int().positive().default(15),
  /** if true, plan step asks opencode to refine the template */
  plan_ai: z.boolean().default(false),
  /** draft plan when a new issue is assigned to the bot (still needs human approve) */
  auto_plan_on_assign: z.boolean().default(true),
  /** run project tests after implement, before push */
  run_tests: z.boolean().default(true),
  /** post human-style PR review after opening the PR */
  auto_review: z.boolean().default(true),
  identity: z
    .object({
      display_name: z.string().default("ReplaceMe"),
      /** personal | bot — bot is the intended production mode */
      mode: z.enum(["personal", "bot"]).default("bot"),
      /** expected `gh` login when using PAT mode (doctor) */
      github_login: z.string().optional(),
    })
    .default({ display_name: "ReplaceMe", mode: "bot" }),
  /**
   * GitHub auth. Runtime PR ops still use `gh` until App is primary;
   * credentials are stored now via `replaceme auth-github`.
   */
  github: z
    .object({
      /** app = GitHub App (primary); pat = gh / GH_TOKEN (fallback) */
      auth: z.enum(["app", "pat"]).default("app"),
      app_id: z.string().optional(),
      /** OAuth client id (optional; future user login). Not secret. */
      client_id: z.string().optional(),
      installation_id: z.string().optional(),
      /** PEM path; default ~/.replaceme/github-app.pem */
      private_key_path: z.string().optional(),
      app_slug: z.string().optional(),
    })
    .default({ auth: "app" }),
  /**
   * Jira auth: oauth = Atlassian OAuth 2.0 (3LO) app (self-hosted “Jira app”);
   * token = email + API token (legacy / dogfood).
   */
  jira: z
    .object({
      auth: z.enum(["oauth", "token"]).default("token"),
      client_id: z.string().optional(),
      /** from accessible-resources after OAuth */
      cloud_id: z.string().optional(),
      redirect_uri: z.string().optional(),
    })
    .default({ auth: "token" }),
  status: z.object({
    in_review: z.string().default("In Review"),
  }).default({ in_review: "In Review" }),
})

export type Config = z.infer<typeof ConfigZ>

/** Partial input before defaults/coercion — used by setup. */
export type ConfigInput = {
  site: string
  email: string
  operator_email?: string
  project: string
  repo: string
  base_branch?: string
  opencode_bin?: string
  poll_interval_sec?: number
  plan_ai?: boolean
  auto_plan_on_assign?: boolean
  run_tests?: boolean
  auto_review?: boolean
  identity?: { display_name?: string; mode?: "personal" | "bot"; github_login?: string }
  github?: {
    auth?: "app" | "pat"
    app_id?: string
    client_id?: string
    installation_id?: string
    private_key_path?: string
    app_slug?: string
  }
  jira?: {
    auth?: "oauth" | "token"
    client_id?: string
    cloud_id?: string
    redirect_uri?: string
  }
  status?: { in_review?: string }
}

export function configPath(): string {
  return path.join(home(), "config.toml")
}

export function renderConfigToml(input: ConfigInput): string {
  const parsed = ConfigZ.parse({
    site: input.site,
    email: input.email,
    operator_email: input.operator_email,
    project: input.project,
    repo: input.repo,
    base_branch: input.base_branch ?? "main",
    opencode_bin: input.opencode_bin ?? "opencode",
    poll_interval_sec: input.poll_interval_sec ?? 15,
    plan_ai: input.plan_ai ?? false,
    auto_plan_on_assign: input.auto_plan_on_assign ?? true,
    run_tests: input.run_tests ?? true,
    auto_review: input.auto_review ?? true,
    identity: {
      display_name: input.identity?.display_name ?? "ReplaceMe",
      mode: input.identity?.mode ?? "bot",
      github_login: input.identity?.github_login,
    },
    github: {
      auth: input.github?.auth ?? "app",
      app_id: input.github?.app_id,
      client_id: input.github?.client_id,
      installation_id: input.github?.installation_id,
      private_key_path: input.github?.private_key_path,
      app_slug: input.github?.app_slug,
    },
    jira: {
      auth: input.jira?.auth ?? "token",
      client_id: input.jira?.client_id,
      cloud_id: input.jira?.cloud_id,
      redirect_uri: input.jira?.redirect_uri,
    },
    status: { in_review: input.status?.in_review ?? "In Review" },
  })
  const lines = [
    `# ReplaceMe config — bot teammate (see docs/bot-lifecycle.md)`,
    `# Assign Jira issues to this bot user; human approves plan + merges PRs.`,
    `# GitHub App + Jira OAuth app (or API token). Secrets only in OS keychain.`,
    ``,
    `site = ${tomlStr(parsed.site)}`,
    `email = ${tomlStr(parsed.email)}`,
    ...(parsed.operator_email ? [`operator_email = ${tomlStr(parsed.operator_email)}`] : []),
    `project = ${tomlStr(parsed.project)}`,
    `repo = ${tomlStr(parsed.repo)}`,
    `base_branch = ${tomlStr(parsed.base_branch)}`,
    `opencode_bin = ${tomlStr(parsed.opencode_bin)}`,
    `poll_interval_sec = ${parsed.poll_interval_sec}`,
    `plan_ai = ${parsed.plan_ai}`,
    `auto_plan_on_assign = ${parsed.auto_plan_on_assign}`,
    `run_tests = ${parsed.run_tests}`,
    `auto_review = ${parsed.auto_review}`,
    ``,
    `[identity]`,
    `display_name = ${tomlStr(parsed.identity.display_name)}`,
    `mode = ${tomlStr(parsed.identity.mode)}`,
    ...(parsed.identity.github_login
      ? [`github_login = ${tomlStr(parsed.identity.github_login)}`]
      : []),
    ``,
    `[github]`,
    `auth = ${tomlStr(parsed.github.auth)}`,
    ...(parsed.github.app_id ? [`app_id = ${tomlStr(parsed.github.app_id)}`] : []),
    ...(parsed.github.client_id ? [`client_id = ${tomlStr(parsed.github.client_id)}`] : []),
    ...(parsed.github.app_slug ? [`app_slug = ${tomlStr(parsed.github.app_slug)}`] : []),
    ...(parsed.github.installation_id
      ? [`installation_id = ${tomlStr(parsed.github.installation_id)}`]
      : []),
    ...(parsed.github.private_key_path
      ? [`private_key_path = ${tomlStr(parsed.github.private_key_path)}`]
      : [`# private_key_path defaults to ~/.replaceme/github-app.pem`]),
    ``,
    `[jira]`,
    `auth = ${tomlStr(parsed.jira.auth)}`,
    ...(parsed.jira.client_id ? [`client_id = ${tomlStr(parsed.jira.client_id)}`] : []),
    ...(parsed.jira.cloud_id ? [`cloud_id = ${tomlStr(parsed.jira.cloud_id)}`] : []),
    ...(parsed.jira.redirect_uri ? [`redirect_uri = ${tomlStr(parsed.jira.redirect_uri)}`] : []),
    ``,
    `[status]`,
    `in_review = ${tomlStr(parsed.status.in_review)}`,
    ``,
  ]
  return lines.join("\n")
}

function tomlStr(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
}

export function writeConfig(input: ConfigInput): Config {
  const text = renderConfigToml(input)
  const cfg = ConfigZ.parse(parse(text))
  const file = configPath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
  return cfg
}

export function tryLoadConfig(): Config | undefined {
  const file = configPath()
  if (!fs.existsSync(file)) return undefined
  const parsed = ConfigZ.safeParse(parse(fs.readFileSync(file, "utf8")))
  return parsed.success ? parsed.data : undefined
}

export function loadConfig(): Config {
  const file = configPath()
  if (!fs.existsSync(file)) {
    throw new Error(`missing ${file} — run \`replaceme setup\``)
  }
  const parsed = ConfigZ.safeParse(parse(fs.readFileSync(file, "utf8")))
  if (!parsed.success) {
    throw new Error(`invalid ${file}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")} — fix or re-run \`replaceme setup\``)
  }
  return parsed.data
}
