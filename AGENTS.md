# ReplaceMe — agent notes

## Read first

1. `docs/eng-plan.md` — source of truth for architecture and T1–T11
2. `docs/design-office-hours.md` — product decisions

## Hard rules

- Do **not** fork OpenCode; spawn `opencode run --auto`
- Merge is never automatic
- Tokens only via OS keychain / env — never commit secrets
- WIP=1 until plan says otherwise
- Prefer smallest vertical slice that dogfoods the loop
- **Primary UX is Jira** (assign bot + `rm plan` / `rm approve`); terminal is `setup` / `serve` only
- Bot should be a **dedicated** Jira + GitHub identity; human approves plan and merges
- Lifecycle: plan → approve → implement → **test** → PR → **review write-up** → human merge
- Spec: `docs/bot-lifecycle.md`

## Layout

```
src/cli bot domain fsm store jira git worker plan secrets config
```

## Verify

```bash
pnpm test
pnpm typecheck
pnpm replaceme --help
```
