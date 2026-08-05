# ReplaceMe — agent notes

## Read first

1. `docs/bot-lifecycle.md` — **product SoT** (company multi-repo spine)
2. `docs/eng-plan.md` — historical eng plan (partially superseded 2026-08-05)
3. `docs/design-office-hours.md` — early product decisions

## Hard rules

- Do **not** fork OpenCode; spawn `opencode run --auto`
- Merge is never automatic
- Tokens only via OS keychain / env — never commit secrets
- WIP=1 until plan says otherwise
- Prefer smallest vertical slice that dogfoods the loop
- **Primary UX is Jira** (`rpm plan` / `rpm approve` / …); terminal is `setup` / `serve` / `config` / `doctor`
- Commands use prefix **`rpm`** (legacy `rm` deprecated)
- Bot = dedicated Jira identity (service account or bot user) + **`replacemebott[bot]`** on GitHub
- **Repo allowlist** (`github_repos`): discovery hard-filtered; empty discovery → primary only
- Lifecycle: plan → approve → implement → **test** → PR(s) → **review write-up** → human merge
- No Forge app in v1; no free-form local path as product UX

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
