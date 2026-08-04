# ReplaceMe — Bot identity & task lifecycle

**Status:** locked direction (2026-08-04)  
**Product name meaning:** *replace me* — a teammate you assign work to, not a personal macro.

---

## Roles (two humans + one bot)

| Role | Who | Owns |
|------|-----|------|
| **Human (you)** | Tunay / team member | Product judgment, plan approval, **merge** |
| **ReplaceMe bot** | Dedicated Atlassian + GitHub identity | Implementation, tests, PR, **written review** |
| **Not** | Your personal account | Avoid: commits/reviews as Tuntii while dogfooding “bot” |

The bot is treated like a junior engineer on the board:

1. You **assign** the Jira issue to the bot (same as assigning a person).
2. Bot drafts a **plan** (with test plan).
3. You **approve** the plan (`rm approve` or later: button).
4. Bot **implements** in a worktree, **runs tests**, opens a **PR**.
5. Bot posts a **human-style PR review** (summary, risks, test evidence, residual TODOs).
6. **You** merge (and close/Done in Jira if needed).

Merge stays human. Review is documentation + quality gate signal, not silent auto-merge.

---

## Why a separate bot account

| Problem with personal account | Bot account |
|-------------------------------|-------------|
| PR author = you; “review” is self-review theatre | Clear actor: bot built it, you merge |
| Jira assignee looks like you did the work | Board shows bot WIP honestly |
| Token blast radius = your whole identity | Scoped bot PAT / API token |
| Hard to hand off to a team later | Same bot user for the whole company |

### Setup checklist (once)

**Atlassian (Jira)** — app-shaped auth

1. Create bot user e.g. `replaceme-bot@…` (assignee on the board).
2. Register an **OAuth 2.0 (3LO)** app at https://developer.atlassian.com/console/myapps/  
   (self-hosted “Jira app”; Forge is optional later for Marketplace hosting).
3. Callback: `http://127.0.0.1:8787/callback` — see `docs/jira-app-setup.md`.
4. ```bash
   pnpm replaceme auth-jira   # authorize **as the bot user**
   ```
5. Assign tickets **to the bot**.
6. Fallback: API token via `replaceme auth` + `[jira] auth = "token"`.

**GitHub (OSS target: App; dogfood: `gh` PAT)**

1. **Primary:** **GitHub App** — install on repos, then:
   ```bash
   pnpm replaceme auth-github   # PEM + app_id + installation_id → auth=app
   ```
   Push / PR / review use installation tokens (`replacemebott[bot]`). See `docs/github-app-setup.md`.
2. **Fallback:** `[github] auth = "pat"` + `gh auth login` / `GH_TOKEN`.

```bash
export JIRA_API_TOKEN=…   # bot Atlassian token
pnpm replaceme serve       # GitHub via App when auth=app
```

---

## Lifecycle (source of truth)

```
assign (Jira → bot)
  → plan          (template + optional OpenCode on repo)
  → await human   (rm approve / rm reject)
  → implement     (OpenCode --auto in worktree)
  → test          (project test command if present)
  → push + PR
  → review        (structured PR review comment as bot)
  → jira In Review + PR link
  → human merge   (outside ReplaceMe)
```

### Gates

| Gate | Owner | Notes |
|------|-------|-------|
| Plan | Human | Scope, files, out-of-scope |
| Merge | Human | Never automatic |
| Review write-up | Bot | Always after PR; like a careful teammate |
| Tests | Bot | Fail the run if configured tests fail |

### FSM states (implementation)

```
synced → planning → awaiting_approval → approved
  → running_worker → testing → pushing → pr_open
  → reviewing → reviewed → jira_updated
```

Terminal: `jira_updated` | `cancelled`.  
Failures: `failed` with `failedFrom` for `rm resume`.

---

## Human-like PR review (what “good” looks like)

Not a green check with no text. A short review body:

1. **Summary** — what the PR does in plain language  
2. **Plan alignment** — matched / drifted from approved plan  
3. **Test evidence** — what ran, pass/fail  
4. **Risks / residuals** — what a human should still eyeball  
5. **Verdict** — `COMMENT` (default when bot is also author) or later `APPROVE` if a *second* reviewer identity exists  

GitHub often **forbids approving your own PR**. Same bot as author → use **comment review** + clear “ready for human merge” line. Separate `reviewer` token later can `APPROVE`.

---

## Triggers

| Trigger | Behaviour |
|---------|-----------|
| Issue **assigned to bot** + `auto_plan_on_assign` | Draft plan + Jira comment (no implement until approve) |
| Comment `rm plan` / `rm approve` / … | Explicit control (current UX) |
| `rm resume` | Continue from `failed` / mid-flight |

Human still approves plan. Assignment alone must **not** silently ship code.

---

## Config sketch

```toml
site = "https://….atlassian.net"
email = "replaceme-bot@…"          # bot Jira user
project = "SCRUM"
repo = "/path/to/target-repo"
plan_ai = true
auto_plan_on_assign = true
run_tests = true
auto_review = true

[identity]
display_name = "ReplaceMe"
# future: reviewer_github_token_env = "REPLACEME_REVIEWER_GH_TOKEN"

[status]
in_review = "In Review"
```

---

## Phased delivery

| Phase | Ship |
|-------|------|
| **A (this slice)** | FSM testing + reviewing; structured PR review; config flags; auto_plan_on_assign; docs |
| **B** | Setup wizard for bot vs personal; separate reviewer GH token; request-changes loop |
| **C** | Forge / webhooks; multi-seat; policy packs (required tests, CODEOWNERS) |

---

## Non-goals (still)

- Auto-merge  
- Impersonating a real human’s name without a dedicated bot account  
- Replacing product/design judgment on plan or merge  
