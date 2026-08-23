#!/usr/bin/env node
import path from "node:path"
import readline from "node:readline/promises"
import { serve } from "../bot/serve.js"
import { loadConfig } from "../config/load.js"
import { nextRun } from "../domain/policy.js"
import { newRun, TERMINAL_STATES, type Run } from "../domain/types.js"
import { transition } from "../fsm/machine.js"
import { ensureWorktree, hasNewCommits } from "../git/worktree.js"
import { createGithubVcs } from "../github/vcs.js"
import { createJiraClient } from "../jira/session.js"
import { generatePlan } from "../plan/generate.js"
import { draftPrReview } from "../review/draft.js"
import { setJiraToken } from "../secrets/keychain.js"
import { runAuthJira } from "./auth-jira.js"
import { acquireLock, releaseLock } from "../store/lock.js"
import { listRuns, loadRun, logsDir, saveRun } from "../store/runs.js"
import { runOpencode } from "../worker/opencode.js"
import { runProjectTests } from "../worker/test-runner.js"
import { orchestrate, type RunDeps } from "./orchestrate.js"
import { runAuthGithub } from "./auth-github.js"
import { runConfigTui } from "./config-tui.js"
import { printDoctor, runDoctor } from "./doctor.js"
import { runSetup } from "./setup.js"

const HELP = `replaceme — bot teammate for Jira task lifecycle

Assign issues to the bot. Human approves plan + merges.

Control panel (terminal TUI):
  replaceme config            Interactive — model, plan_ai, tests, poll, …
  replaceme config show
  replaceme config model provider/model

Jira comments (prefix rpm):
  rpm plan | approve | reject | status | resume | stop | help
  rpm config …                same knobs from a ticket (optional)

  rpm approve → implement → test → PR → human-style review → Jira In Review

Setup (open source):
  replaceme setup             Full wizard — start here (docs/SETUP.md)
  replaceme auth-jira         Atlassian OAuth app (3LO)
  replaceme auth-github       GitHub App PEM + ids
  replaceme doctor            Health check
  replaceme auth              Jira API token fallback
  replaceme serve             Daemon (leave running)

Debug: sync | next | standup | plan | approve | run | resume

Config: ~/.replaceme/config.toml
Docs:   docs/SETUP.md
`

function requireRun(key: string | undefined): Run {
  if (!key) throw new Error("usage: replaceme <command> KEY")
  const run = loadRun(key)
  if (!run) throw new Error(`no run for ${key} — post \`rpm plan\` on the issue (with serve running) or \`replaceme sync\``)
  return run
}

async function jira() {
  const cfg = loadConfig()
  return { cfg, client: await createJiraClient(cfg) }
}

async function cmdAuth(): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr })
  const token = (await rl.question("Jira API token (input not hidden): ")).trim()
  rl.close()
  if (!token) throw new Error("empty token")
  await setJiraToken(token)
  console.log("token stored in OS keychain (service: replaceme)")
  console.log("next: `replaceme setup` (if no config) then `replaceme serve`")
}

async function cmdServe(): Promise<void> {
  const { cfg, client } = await jira()
  const ac = new AbortController()
  const stop = () => {
    console.log("\nserve: shutting down…")
    ac.abort()
  }
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
  await serve({ cfg, client, signal: ac.signal })
}

async function cmdSync(): Promise<void> {
  const { cfg, client } = await jira()
  const tickets = await client.myOpenIssues(cfg.project)
  let created = 0
  for (const t of tickets) {
    const existing = loadRun(t.key)
    if (existing) {
      saveRun({ ...existing, ticket: t })
    } else {
      saveRun(newRun(t))
      created++
    }
  }
  console.log(`synced ${tickets.length} issue(s), ${created} new`)
}

function cmdNext(): void {
  const pick = nextRun(listRuns())
  if (!pick) {
    console.log("nothing to do — sprint empty or all done. Post `rpm plan` on a Jira issue (serve running).")
    return
  }
  console.log(`${pick.key} [${pick.state}] ${pick.ticket.summary}`)
  const hint: Partial<Record<Run["state"], string>> = {
    synced: `on Jira: rpm plan`,
    awaiting_approval: `on Jira: rpm approve  (or edit plan then approve)`,
    approved: `on Jira: rpm resume  (or serve will run after approve)`,
    failed: `on Jira: rpm resume`,
    pr_open: `on Jira: rpm resume`,
  }
  if (hint[pick.state]) console.log(`→ ${hint[pick.state]}`)
}

async function cmdPlan(key: string | undefined, ai: boolean): Promise<void> {
  const cfg = loadConfig()
  let run = requireRun(key)
  run = transition(run, "plan")
  saveRun(run)
  try {
    const planPath = await generatePlan(run, cfg, { ai })
    run = { ...transition(run, "plan_ready"), planPath }
    saveRun(run)
    console.log(`plan: ${planPath}\non Jira: rpm approve`)
  } catch (e) {
    saveRun(transition(run, "fail", String(e instanceof Error ? e.message : e)))
    throw e
  }
}

function cmdApprove(key: string | undefined, event: "approve" | "reject"): void {
  const run = transition(requireRun(key), event)
  saveRun(run)
  if (event === "reject") {
    releaseLock(run.key)
    console.log(`cancelled ${run.key}`)
  } else {
    console.log(`approved — replaceme run ${run.key}  (or post rpm approve on Jira with serve)`)
  }
}

async function cmdRun(key: string | undefined): Promise<void> {
  const run = requireRun(key)
  if (
    !["approved", "failed", "pr_open", "reviewing", "reviewed", "running_worker", "testing", "pushing"].includes(
      run.state,
    )
  ) {
    throw new Error(`${run.key} is '${run.state}' — nothing to run/resume`)
  }
  const { cfg, client } = await jira()
  acquireLock(run.key)
  const vcs = createGithubVcs(cfg)
  const deps: RunDeps = {
    ensureWorktree,
    runWorker: (dir, r) =>
      runOpencode(
        cfg.opencode_bin,
        dir,
        `Implement Jira ticket ${r.key}: ${r.ticket.summary}.\nFollow the approved plan at ${r.planPath} and docs/plans/${r.key}.md on the branch. Include tests if applicable. Commits must mention ${r.key}. Do not push, do not merge.`,
        path.join(logsDir(), `${r.key}-run.log`),
        { model: cfg.opencode_model },
      ),
    runTests: (dir) => runProjectTests(dir),
    hasNewCommits,
    push: (dir) => vcs.push(dir),
    prView: (dir) => vcs.prView(dir),
    prCreate: (dir, title, body) => vcs.prCreate(dir, title, body),
    prChecks: (dir) => vcs.prChecks(dir),
    draftReview: (r) => draftPrReview(r, { displayName: cfg.identity.display_name }),
    prReview: (dir, body, event) => vcs.prReview(dir, body, event),
    jiraComment: (k, text) => client.addComment(k, text),
    jiraTransition: (k, status) => client.transitionTo(k, status),
    save: saveRun,
    log: console.log,
  }
  const done = await orchestrate(run, cfg, deps)
  if (TERMINAL_STATES.includes(done.state)) {
    releaseLock(done.key)
    console.log(`PR: ${done.prUrl}`)
  } else {
    console.error(`${done.key} stopped in '${done.state}': ${done.error ?? "see logs"}`)
    process.exitCode = 1
  }
}

function cmdStandup(): void {
  const runs = listRuns()
  if (runs.length === 0) {
    console.log("no runs yet")
    return
  }
  for (const r of runs.sort((a, b) => a.ticket.order - b.ticket.order)) {
    const extra = [r.prUrl, r.error].filter(Boolean).join(" — ")
    console.log(`${r.key.padEnd(10)} ${r.state.padEnd(18)} ${r.ticket.summary}${extra ? ` — ${extra}` : ""}`)
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const cmd = args[0]
  const key = args.find((a, i) => i > 0 && !a.startsWith("-"))
  switch (cmd) {
    case undefined:
    case "help":
    case "-h":
    case "--help":
      process.stdout.write(HELP)
      break
    case "version":
    case "-v":
    case "--version":
      console.log("0.0.1")
      break
    case "setup":
      await runSetup()
      break
    case "config":
    case "tui":
    case "settings":
      await runConfigTui(args.slice(1))
      break
    case "doctor": {
      const { checks, exitCode } = await runDoctor()
      printDoctor(checks)
      process.exitCode = exitCode
      break
    }
    case "auth":
      await cmdAuth()
      break
    case "auth-jira":
    case "jira-auth":
      await runAuthJira()
      break
    case "auth-github":
    case "github-auth":
      await runAuthGithub()
      break
    case "serve":
    case "serv": // common typo
      await cmdServe()
      break
    case "sync":
      await cmdSync()
      break
    case "next":
      cmdNext()
      break
    case "plan":
      await cmdPlan(key, args.includes("--ai"))
      break
    case "approve":
      cmdApprove(key, "approve")
      break
    case "reject":
      cmdApprove(key, "reject")
      break
    case "run":
    case "resume":
      await cmdRun(key)
      break
    case "standup":
      cmdStandup()
      break
    default:
      process.stderr.write(`replaceme: unknown command: ${cmd}\n\n${HELP}`)
      process.exitCode = 1
  }
}

main().catch((e: unknown) => {
  console.error(`replaceme: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
