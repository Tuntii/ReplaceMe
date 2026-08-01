#!/usr/bin/env node
import path from "node:path"
import readline from "node:readline/promises"
import { loadConfig } from "../config/load.js"
import { nextRun } from "../domain/policy.js"
import { newRun, TERMINAL_STATES, type Run } from "../domain/types.js"
import { transition } from "../fsm/machine.js"
import { prCreate, prView } from "../git/gh.js"
import { ensureWorktree, hasNewCommits, push } from "../git/worktree.js"
import { jiraClient } from "../jira/client.js"
import { generatePlan } from "../plan/generate.js"
import { getJiraToken, setJiraToken } from "../secrets/keychain.js"
import { acquireLock, releaseLock } from "../store/lock.js"
import { listRuns, loadRun, logsDir, saveRun } from "../store/runs.js"
import { runOpencode } from "../worker/opencode.js"
import { orchestrate, type RunDeps } from "./orchestrate.js"

const HELP = `replaceme — Jira sprint lifecycle orchestrator (OpenCode worker)

Usage:
  replaceme auth              Store Jira API token in OS keychain
  replaceme sync              Pull assigned open issues into local runs
  replaceme next              Show the next ticket (WIP=1)
  replaceme plan KEY [--ai]   Draft plan (template; --ai refines via opencode)
  replaceme approve KEY       Approve plan (human gate)
  replaceme reject KEY        Reject plan
  replaceme run KEY           Worktree → opencode --auto → push → PR → Jira
  replaceme resume KEY        Continue after a failure
  replaceme standup           Session summary

Config: ~/.replaceme/config.toml   Docs: docs/eng-plan.md
`

function requireRun(key: string | undefined): Run {
  if (!key) throw new Error("usage: replaceme <command> KEY")
  const run = loadRun(key)
  if (!run) throw new Error(`no run for ${key} — did you \`replaceme sync\`?`)
  return run
}

async function jira() {
  const cfg = loadConfig()
  return { cfg, client: jiraClient({ site: cfg.site, email: cfg.email, token: await getJiraToken() }) }
}

async function cmdAuth(): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr })
  const token = (await rl.question("Jira API token (input not hidden): ")).trim()
  rl.close()
  if (!token) throw new Error("empty token")
  await setJiraToken(token)
  console.log("token stored in OS keychain (service: replaceme)")
}

async function cmdSync(): Promise<void> {
  const { cfg, client } = await jira()
  const tickets = await client.myOpenIssues(cfg.project)
  let created = 0
  for (const t of tickets) {
    const existing = loadRun(t.key)
    if (existing) {
      saveRun({ ...existing, ticket: t }) // refresh snapshot, never clobber FSM state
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
    console.log("nothing to do — sprint empty or all done. `replaceme sync` to refresh.")
    return
  }
  console.log(`${pick.key} [${pick.state}] ${pick.ticket.summary}`)
  const hint: Partial<Record<Run["state"], string>> = {
    synced: `replaceme plan ${pick.key}`,
    awaiting_approval: `edit ${pick.planPath} then: replaceme approve ${pick.key}`,
    approved: `replaceme run ${pick.key}`,
    failed: `replaceme resume ${pick.key}`,
    pr_open: `replaceme resume ${pick.key}`,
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
    console.log(`plan: ${planPath}\nedit it, then: replaceme approve ${run.key}`)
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
    console.log(`approved — replaceme run ${run.key}`)
  }
}

async function cmdRun(key: string | undefined): Promise<void> {
  const run = requireRun(key)
  if (!["approved", "failed", "pr_open", "running_worker", "pushing"].includes(run.state)) {
    throw new Error(`${run.key} is '${run.state}' — nothing to run/resume`)
  }
  const { cfg, client } = await jira()
  acquireLock(run.key)
  const deps: RunDeps = {
    ensureWorktree,
    runWorker: (dir, r) =>
      runOpencode(
        cfg.opencode_bin,
        dir,
        `Implement Jira ticket ${r.key}: ${r.ticket.summary}.\nFollow the approved plan at ${r.planPath} exactly. Commit your work with clear messages. Do not push, do not merge.`,
        path.join(logsDir(), `${r.key}-run.log`),
      ),
    hasNewCommits,
    push,
    prView,
    prCreate,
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
    case "auth":
      await cmdAuth()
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
