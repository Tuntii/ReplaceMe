# ReplaceMe

Open-source **task lifecycle teammate** (*replace me*): assign a Jira issue to a **bot account** like a human. It plans, waits for your approval, implements via [OpenCode](https://opencode.ai), runs tests, opens a PR, and posts a **human-style review**. You merge.

You stop copy-pasting tickets into a chat.

> Name is a placeholder until launch.

## Status

**Phase 0 + Jira comment bot.** TypeScript vertical slice (T1–T11) plus primary UX: **Jira comments only**. Terminal is setup (`auth` + `serve`), not the daily driver. See [docs/eng-plan.md](docs/eng-plan.md).

## Docs

| Doc | What |
|-----|------|
| [docs/design-office-hours.md](docs/design-office-hours.md) | Problem, wedge, product decisions |
| [docs/eng-plan.md](docs/eng-plan.md) | Architecture, FSM, modules, tasks |
| [docs/tasks-eng-review.jsonl](docs/tasks-eng-review.jsonl) | Machine-readable eng tasks |

## How you work (daily)

1. Create a **bot** Atlassian + GitHub user (not your personal account) — see [docs/bot-lifecycle.md](docs/bot-lifecycle.md).
2. Leave `replaceme serve` running (authenticated as the bot).
3. **Assign** the Jira issue to the bot (like a teammate).
4. Approve the plan and control the run from Jira comments:

```
rm plan       # (optional if auto_plan_on_assign) draft plan + test plan
rm approve    # implement → test → PR → written PR review → Jira In Review
rm reject     # cancel
rm status     # state + PR url
rm resume     # continue after a failure
rm stop       # cancel when possible
```

**Human keeps:** plan approval + merge. **Bot owns:** implement, test, PR, review write-up.

## Setup (once)

```bash
pnpm install
pnpm replaceme setup    # config.toml + API token + connection test
pnpm replaceme serve    # leave running
```

`setup` asks for site, email, project key, repo path, status name, then stores the
Jira API token in the OS keychain (create one at
https://id.atlassian.com/manage-profile/security/api-tokens).

Requires: Node 22+, `git`, `gh`, `opencode` on PATH, Jira Cloud API token.

On each issue that is **assigned to you** and not Done, post `rm plan` in a comment.

## Architecture (short)

- **Surface:** Jira issue comments (`rm …`)
- **Daemon:** `replaceme serve` polls assigned open issues
- **Orchestrator:** FSM (plan gate → worker → PR → Jira)
- **Worker:** `opencode run --auto --dir <worktree>`
- **VCS:** git worktree per run + `gh pr create`
- **Secrets:** OS keychain (or `JIRA_API_TOKEN`)
- **Store:** `~/.replaceme/runs/`, `cursor.json` for comment watermarks

Merge stays human. WIP = 1.

## Threat model (sketch)

- Automates code + PR + Jira after **one** plan approval (`rm approve`); **merge stays human**
- API tokens never in git; keychain or env only
- Only comments from the configured operator email are executed (when Jira exposes email); issues are already limited to assignee = you
- Bot replies are tagged `[replaceme]` and never re-parsed as commands
- `--auto` on OpenCode can approve tool use — only run on trusted repos/plans
- Logs must redact tokens

## Develop

```bash
cd ReplaceMe
pnpm install
pnpm test
pnpm typecheck
pnpm replaceme --help
```

Debug CLI (optional): `sync`, `next`, `plan`, `approve`, `run`, `standup` — same FSM as the bot.

## License

MIT (planned).
