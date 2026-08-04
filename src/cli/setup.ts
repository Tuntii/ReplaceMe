import fs from "node:fs"
import path from "node:path"
import readline from "node:readline/promises"
import { configPath, tryLoadConfig, writeConfig, type Config, type ConfigInput } from "../config/load.js"
import { createJiraClient } from "../jira/session.js"
import { hasJiraToken, setJiraToken } from "../secrets/keychain.js"
import { home } from "../store/runs.js"

function normalizeSite(raw: string): string {
  let s = raw.trim().replace(/\/+$/, "")
  if (s && !/^https?:\/\//i.test(s)) s = `https://${s}`
  s = s.replace(/\/browse\/.*$/i, "")
  return s
}

function yn(raw: string, defaultYes: boolean): boolean {
  const t = raw.trim().toLowerCase()
  if (!t) return defaultYes
  return t === "y" || t === "yes"
}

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

export async function runSetup(opts?: { cwd?: string }): Promise<void> {
  const cwd = opts?.cwd ?? process.cwd()
  const existing = tryLoadConfig()
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr })

  console.log(`
replaceme setup — bot teammate
──────────────────────────────
Config:  ${configPath()}  (no secrets)
Token:   OS keychain (Jira API)
Docs:    docs/bot-lifecycle.md

Model:
  • bot Jira user  = assignee + API identity  (email)
  • human operator = who may post rm approve  (operator_email)
  • bot GitHub     = PR author + review comment (gh auth / GH_TOKEN)
  • you            = plan approval + merge
`)

  if (existing) {
    console.log(`Existing config found — blanks keep current values.\n`)
  }

  try {
    const modeRaw = (
      await ask(rl, "Identity mode: bot | personal", {
        default: existing?.identity.mode ?? "bot",
      })
    ).toLowerCase()
    const mode = modeRaw === "personal" ? "personal" : "bot"

    if (mode === "bot") {
      console.log(`
Bot accounts (create once if you do not have them yet):
  Jira:   invite a user e.g. replaceme-bot@yourdomain to the site/project
          → API token: https://id.atlassian.com/manage-profile/security/api-tokens
  GitHub: machine user e.g. replaceme-bot with write on the target repo
          → then: gh auth login  (as that user)  OR  export GH_TOKEN=…
`)
    }

    const site = normalizeSite(
      await ask(rl, "Jira site (https://yoursite.atlassian.net)", {
        default: existing?.site ?? "",
        required: !existing,
      }),
    )

    const email = await ask(rl, mode === "bot" ? "Bot Atlassian email (assignee + API)" : "Atlassian email", {
      default: existing?.email ?? "",
      required: !existing,
    })

    let operator_email: string | undefined
    if (mode === "bot") {
      operator_email = await ask(rl, "Human operator email (who posts rm approve)", {
        default: existing?.operator_email ?? "",
        required: true,
      })
      if (operator_email.toLowerCase() === email.toLowerCase()) {
        console.error(
          "  warning: operator_email == bot email — commands and bot are the same person; OK for dogfood only",
        )
      }
    }

    const project = (
      await ask(rl, "Project key (e.g. SCRUM from SCRUM-6)", {
        default: existing?.project ?? "",
        required: !existing,
      })
    ).toUpperCase()

    const repoRaw = await ask(rl, "Target git repo (absolute path)", {
      default: existing?.repo ?? cwd,
      required: true,
    })
    const repo = path.resolve(repoRaw)
    if (!fs.existsSync(repo)) {
      console.error(`  warning: path does not exist yet: ${repo}`)
    } else if (!fs.existsSync(path.join(repo, ".git"))) {
      console.error(`  warning: no .git under ${repo}`)
    }

    const github_login =
      mode === "bot"
        ? await ask(rl, "Bot GitHub login (optional, for doctor checks)", {
            default: existing?.identity.github_login ?? "",
            required: false,
          })
        : existing?.identity.github_login

    const base_branch = await ask(rl, "Base branch", {
      default: existing?.base_branch ?? "main",
    })
    const in_review = await ask(rl, "Jira status name after PR (exact)", {
      default: existing?.status.in_review ?? "In Review",
    })
    const pollRaw = await ask(rl, "Poll interval seconds", {
      default: String(existing?.poll_interval_sec ?? 15),
    })
    const poll_interval_sec = Math.max(5, Number.parseInt(pollRaw, 10) || 15)

    const plan_ai = yn(
      await ask(rl, "OpenCode refines plan against repo? (Y/n)", {
        default: existing?.plan_ai === false ? "n" : "Y",
        required: false,
      }),
      true,
    )
    const auto_plan_on_assign = yn(
      await ask(rl, "Auto-plan when issue assigned to bot? (Y/n)", {
        default: existing?.auto_plan_on_assign === false ? "n" : "Y",
        required: false,
      }),
      true,
    )
    const run_tests = yn(
      await ask(rl, "Run project tests after implement? (Y/n)", {
        default: existing?.run_tests === false ? "n" : "Y",
        required: false,
      }),
      true,
    )
    const auto_review = yn(
      await ask(rl, "Post human-style PR review after open? (Y/n)", {
        default: existing?.auto_review === false ? "n" : "Y",
        required: false,
      }),
      true,
    )

    const display_name = await ask(rl, "Bot display name", {
      default: existing?.identity.display_name ?? "ReplaceMe",
    })

    const input: ConfigInput = {
      site,
      email,
      operator_email: mode === "bot" ? operator_email : undefined,
      project,
      repo,
      base_branch,
      poll_interval_sec,
      plan_ai,
      auto_plan_on_assign,
      run_tests,
      auto_review,
      identity: {
        display_name,
        mode,
        github_login: github_login || undefined,
      },
      status: { in_review },
    }

    let cfg: Config
    try {
      cfg = writeConfig(input)
    } catch (e) {
      throw new Error(`could not write config: ${e instanceof Error ? e.message : e}`)
    }
    console.log(`\nconfig written: ${configPath()}`)
    fs.mkdirSync(home(), { recursive: true })

    console.log(`
Jira API token for ${cfg.email}
  https://id.atlassian.com/manage-profile/security/api-tokens
`)
    const had = await hasJiraToken()
    if (had) {
      const keep = yn(
        await ask(rl, "Token already stored — keep it? (Y/n)", { default: "Y", required: false }),
        true,
      )
      if (!keep) {
        await storeToken(await ask(rl, "Bot Jira API token (input not hidden)", { required: true }))
      } else {
        console.log("token: kept existing")
      }
    } else {
      await storeToken(await ask(rl, "Bot Jira API token (input not hidden)", { required: true }))
    }

    const doTest = yn(
      await ask(rl, "Test Jira as bot now? (Y/n)", { default: "Y", required: false }),
      true,
    )
    if (doTest) {
      try {
        const client = await createJiraClient(cfg)
        const issues = await client.myOpenIssues(cfg.project)
        console.log(`\nok — as ${cfg.email}: ${issues.length} open assigned issue(s) in ${cfg.project}`)
        if (issues.length === 0) {
          console.log("  Assign a ticket TO THE BOT, then serve will auto-plan (if enabled).")
        } else {
          for (const t of issues.slice(0, 5)) console.log(`  - ${t.key}  ${t.summary}`)
        }
      } catch (e) {
        console.error(`\nconnection failed: ${e instanceof Error ? e.message : e}`)
        process.exitCode = 1
        return
      }
    }

    console.log(`
done.

Daily loop:
  1. pnpm replaceme doctor     # optional health check
  2. pnpm replaceme serve     # leave running (gh auth = bot)
  3. In Jira: assign issue → bot
  4. Human comments:  rm approve
  5. Human merges the PR

GitHub: make sure \`gh auth status\` shows the bot login before serve.
`)
  } finally {
    rl.close()
  }
}

async function storeToken(token: string): Promise<void> {
  try {
    await setJiraToken(token)
    console.log("token stored in OS keychain (service: replaceme)")
  } catch (e) {
    console.error(`keychain failed: ${e instanceof Error ? e.message : e}`)
    console.error("set instead: export JIRA_API_TOKEN='…'")
    throw new Error("could not store token — use JIRA_API_TOKEN env or fix keychain")
  }
}
