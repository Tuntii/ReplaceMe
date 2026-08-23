# ReplaceMe — Bot identity & task lifecycle

**Status:** locked direction (2026-08-04); company multi-repo spine (2026-08-05)  
**Product name meaning:** *replace me* — a teammate you assign work to, not a personal macro.  
**Product SoT** for behavior. eng-plan is historical architecture notes.

---

## Omurga (company v1)

> Assign bot → plan → human `rpm approve` → implement/test → **PR per changed repo** → review write-up → human merge.

- Terminal: `setup` / `serve` / `config` / `doctor` only for ops.  
- Daily: **Jira comments** with prefix **`rpm`** (not `rm`).  
- WIP implement = 1 ticket. Forge Marketplace app = later.

### Multi-repo

| Rule | Behavior |
|------|----------|
| Allowlist | `github_repos` (+ primary `github_repo`) in config — company registry |
| Discovery | Issue text + remote links, **hard-filtered** to allowlist |
| Empty discovery | **Primary only** (not every allowlisted repo) |
| Outside allowlist | Dropped (logged) |
| Layout | `~/.replaceme/repos/<owner>/<name>` + worktrees; multi → bundle |
| PRs | One PR per repo that received commits |

---

## Roles (two humans + one bot)

| Role | Who | Owns |
|------|-----|------|
| **Human (you)** | Team member | Product judgment, plan approval, **merge** |
| **ReplaceMe bot (Jira)** | Service Account or dedicated bot user | Assignee; plan/progress/done comments |
| **ReplaceMe bot (GitHub)** | `replacemebott[bot]` (official App) | Branches, PRs, review comments |
| **Not** | Your personal account | Avoid: commits/reviews as yourself while dogfooding “bot” |

**Platform note:** Jira Cloud self-hosted REST has no Forge `asApp` actor. Bot is an Atlassian **account** identity until a future Forge hybrid.

The bot is treated like a junior engineer on the board:

1. You **assign** the Jira issue to the bot (same as assigning a person).
2. Bot drafts a **plan** (repos listed; with test plan).
3. You **approve** the plan (`rpm approve` or later: button).
4. Bot **implements** in worktree(s), **runs tests**, opens **PR(s)**.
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

**GitHub — official public App only (`replacemebott`)**

1. **Install** https://github.com/apps/replacemebott/installations/new on target repos.  
   Users must **not** create their own GitHub App.
2. ```bash
   pnpm replaceme auth-github   # installation_id + operator PEM → auth=app
   ```
3. Push / PR / review as **`replacemebott[bot]`**. See `docs/github-app-setup.md`.
4. Dev fallback only: `[github] auth = "pat"` + `gh auth login`.

---

## Lifecycle (source of truth)

```
assign (Jira → bot)
  → plan          (template + optional OpenCode on repo)
  → await human   (rpm approve / rpm reject, or move the card to In Progress)
  → implement     (plan committed as docs/plans/<KEY>.md, then OpenCode --auto)
  → test          (project test command if present)
  → push + PR     (body is spec excerpt; title includes KEY for Jira Development)
  → jira In Review + PR link
  → ci            (wait for PR checks; failure → jira Blocked + run failed)
  → review        (structured PR review comment as bot)
  → human merge   (outside ReplaceMe)
```

### Gates

| Gate | Owner | Notes |
|------|-------|-------|
| Plan | Human | Scope, files, out-of-scope |
| Merge | Human | Never automatic |
| Review write-up | Bot | Always after PR; like a careful teammate |
| Tests | Bot | Fail the run if configured tests fail |
| CI | GitHub | Checks on the PR; failure parks the card in `[status].blocked` |

### FSM states (implementation)

```
synced → planning → awaiting_approval → approved
  → running_worker → testing → pushing → pr_open (CI gate)
  → reviewing → reviewed → jira_updated
```

Terminal: `jira_updated` | `cancelled`.  
Failures: `failed` with `failedFrom` for `rpm resume`. `pr_open` can fail too,
so a resume after a CI failure re-checks CI rather than skipping it.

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
| Comment `rpm plan` / `rpm approve` / `rpm config` / … | Explicit control (current UX) |
| `rpm resume` | Continue from `failed` / mid-flight |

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
ci_wait_sec = 600                  # wait for PR checks before review; 0 disables
webhook_port = 0                   # 0 = poll only; a port also needs webhook_secret
# webhook_secret = "…"             # Jira webhook secret; X-Hub-Signature is verified

[identity]
display_name = "ReplaceMe"
# future: reviewer_github_token_env = "REPLACEME_REVIEWER_GH_TOKEN"

[status]
in_progress = "In Progress"        # moving the card here approves the plan
in_review = "In Review"
blocked = "Blocked"                # where a CI failure parks the card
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
