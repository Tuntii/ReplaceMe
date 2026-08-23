# ReplaceMe

Open-source **task lifecycle teammate** (*replace me*): assign a Jira issue to a bot like a human. It plans, waits for your approval, implements via [OpenCode](https://opencode.ai), runs tests, opens a PR (GitHub App), and posts a human-style review. **You merge.**

You stop copy-pasting tickets into a chat.

## Quick start

```bash
git clone https://github.com/Tuntii/ReplaceMe.git
cd ReplaceMe
pnpm install
pnpm replaceme setup    # full interactive wizard
pnpm replaceme config   # TUI — model, plan_ai, tests, poll, …
pnpm replaceme doctor
pnpm replaceme serve    # leave running
```

Then in Jira: assign an issue to the bot. After the plan looks good, comment `rpm approve` **or** move the card to In Progress. You still merge the PR.

**Full guide:** [docs/SETUP.md](docs/SETUP.md)

## Daily commands (Jira comments)

```
rpm plan       # draft plan (optional if auto_plan_on_assign)
rpm approve    # implement → test → CI → PR → review (or move card to In Progress)
rpm reject     # cancel
rpm status     # state + PR url
rpm resume     # continue after failure
rpm stop       # cancel when possible
rpm config     # show / set model, plan_ai, auto_plan, tests, review, poll
rpm help
```

## CLI

```
replaceme setup          # comprehensive OSS wizard
replaceme config         # interactive TUI (model, flags, OpenCode login)
replaceme config show
replaceme auth-jira      # Atlassian OAuth app (recommended)
replaceme auth-github    # GitHub App credentials
replaceme auth           # Jira API token fallback
replaceme doctor         # health check
replaceme serve          # daemon
```

## Architecture

| Piece | Role |
|-------|------|
| Jira comments / assign | Primary UX |
| `replaceme serve` | Local daemon (poll; optional Jira webhook) |
| OpenCode | Coding worker |
| Official GitHub App ([replacemebott](https://github.com/apps/replacemebott)) | Push + PR as `replacemebott[bot]` — users install, never create their own App |
| Human | Plan gate + merge |

See [docs/bot-lifecycle.md](docs/bot-lifecycle.md) and [docs/eng-plan.md](docs/eng-plan.md).

## Requirements

- Node 22+, pnpm, git, [gh](https://cli.github.com/), [OpenCode](https://opencode.ai) (`opencode auth login` + optional model pin)
- Jira Cloud + GitHub repo

Secrets: OS keychain + `~/.replaceme/` (never commit).

## Develop

```bash
pnpm test
pnpm typecheck
pnpm replaceme --help
```

## Docs

| Doc | What |
|-----|------|
| [docs/SETUP.md](docs/SETUP.md) | **Start here** — wizard + auth |
| [docs/bot-lifecycle.md](docs/bot-lifecycle.md) | Product model |
| [docs/github-app-setup.md](docs/github-app-setup.md) | GitHub App |
| [docs/jira-app-setup.md](docs/jira-app-setup.md) | Jira OAuth |
| [docs/eng-plan.md](docs/eng-plan.md) | Engineering plan |

## License

MIT
