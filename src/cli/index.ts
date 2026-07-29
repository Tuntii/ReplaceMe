#!/usr/bin/env node

const HELP = `replaceme — Jira sprint lifecycle orchestrator (OpenCode worker)

Usage:
  replaceme <command>

Commands (planned):
  auth       Store Jira credentials in OS keychain
  sync       Pull assigned / sprint issues
  next       Pick next ticket (WIP=1)
  plan       Draft plan for KEY
  approve    Approve plan for KEY
  run        Execute approved plan → PR → Jira
  resume     Continue FSM from last state
  standup    Session summary
  help       Show this help
  version    Show version

Docs: docs/eng-plan.md
`

const version = "0.0.1"
const [cmd] = process.argv.slice(2)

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
    process.stdout.write(`${version}\n`)
    break
  default:
    process.stderr.write(
      `replaceme: unknown or not-yet-implemented command: ${cmd}\nSee docs/eng-plan.md (T1–T11).\n`,
    )
    process.exitCode = 1
}
