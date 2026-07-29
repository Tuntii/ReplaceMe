# ReplaceMe

Open-source **task lifecycle orchestrator** for developers. Jira sprint loop → plan approval → [OpenCode](https://opencode.ai) worker → PR → Jira update.

You stop copy-pasting tickets into a chat.

> Name is a placeholder until launch.

## Status

**Planning / scaffold.** Phase 0 = TypeScript CLI vertical slice (see [docs/eng-plan.md](docs/eng-plan.md)). Daemon + TUI come after dogfood.

## Docs

| Doc | What |
|-----|------|
| [docs/design-office-hours.md](docs/design-office-hours.md) | Problem, wedge, product decisions |
| [docs/eng-plan.md](docs/eng-plan.md) | Architecture, FSM, modules, tasks T1–T11 |
| [docs/tasks-eng-review.jsonl](docs/tasks-eng-review.jsonl) | Machine-readable eng tasks |

## Intended CLI (v0)

```bash
replaceme auth          # store Jira token in OS keychain
replaceme sync         # pull assigned / sprint issues
replaceme next         # pick next ticket (WIP=1)
replaceme plan KEY     # template + optional OpenCode plan pass
replaceme approve KEY  # human gate
replaceme run KEY      # worktree → opencode run --auto → gh pr → Jira
replaceme resume KEY   # continue FSM after failure
replaceme standup      # session summary
```

## Architecture (short)

- **Orchestrator** owns state machine and connectors; does **not** fork OpenCode
- **Worker:** `opencode run --auto --dir <worktree>`
- **VCS:** git worktree per run + `gh pr create`
- **Tracker:** Jira Cloud REST (first)
- **Secrets:** OS keychain (not plain config)
- **Store:** `~/.replaceme/runs/<KEY>.json`

See eng plan for full FSM diagram and failure modes.

## Threat model (sketch)

- Automates code + PR + Jira transitions after **one** plan approval; **merge stays human**
- API tokens never in git; prefer keychain + env
- `--auto` on OpenCode can approve tool use — only run on trusted repos/plans
- Logs must redact tokens

## Develop

```bash
cd ReplaceMe
pnpm install   # when package.json deps land
pnpm test
pnpm replaceme --help
```

Requires: Node 22+, `git`, `gh`, `opencode` on PATH, Jira Cloud API token.

## License

MIT (planned).
