# ReplaceMe — Setup guide (open source)

Self-hosted **task lifecycle teammate**. You approve the plan and merge the PR.
ReplaceMe implements, tests, opens the PR, and writes a review.

```bash
git clone https://github.com/Tuntii/ReplaceMe.git
cd ReplaceMe
pnpm install
pnpm replaceme setup      # full wizard (recommended)
pnpm replaceme doctor
pnpm replaceme serve      # leave running
```

---

## What you need

| Requirement | Why |
|-------------|-----|
| **Node.js 22+** | Runtime |
| **pnpm** | Package manager |
| **git** | Worktrees + commits |
| **[gh](https://cli.github.com/)** | PR create/review CLI |
| **[OpenCode](https://opencode.ai)** | Coding worker (`opencode` on PATH) |
| **Jira Cloud** site + project | Ticket board |
| **GitHub** repo with write access | PRs |

Secrets never go in git. They live in the **OS keychain** and `~/.replaceme/*.pem`.

---

## Mental model

```
You                    ReplaceMe                         Systems
───                    ─────────                         ───────
Assign ticket    →     (poll Jira)
rm approve       →     plan was already drafted
                       OpenCode in worktree
                       tests
                       push + PR (GitHub App)
                       human-style PR review
                       Jira → In Review
Merge PR         →
```

| Role | Who |
|------|-----|
| Human | Plan approval + merge |
| Bot identity (Jira) | User you assign tickets to |
| GitHub App | Opens PRs as `your-app[bot]` |

---

## Wizard steps (`replaceme setup`)

The wizard walks you through **8 steps**:

1. **Prerequisites** — Node, git, gh, opencode  
2. **Identity** — bot teammate vs personal dogfood  
3. **Workspace** — Jira site, project, emails, repo path, status name  
4. **Lifecycle policy** — plan AI, auto-plan, tests, auto-review  
5. **Jira auth** — OAuth app (recommended) or API token  
6. **GitHub App** — App ID, installation, private key (or `gh` PAT)  
7. **Doctor** — live health check  
8. **Next steps** — how to run daily  

You can re-run `setup` anytime; Enter keeps existing defaults.

### Standalone auth (if you skipped a step)

```bash
pnpm replaceme auth-jira      # Atlassian OAuth 2.0 (3LO)
pnpm replaceme auth-github    # GitHub App PEM + ids
pnpm replaceme auth           # Jira API token only (fallback)
pnpm replaceme doctor
```

---

## Jira auth options

### A) OAuth 2.0 app (recommended)

Closest to a “Jira app” for self-hosted OSS. See [jira-app-setup.md](./jira-app-setup.md).

1. https://developer.atlassian.com/console/myapps/ → OAuth 2.0 integration  
2. Callback: `http://127.0.0.1:8787/callback`  
3. Scopes: `read:jira-work` `write:jira-work` `read:jira-user` `read:me` `offline_access`  
4. In the wizard (or `auth-jira`), paste Client ID + secret  
5. Browser opens → log in as the **bot** Atlassian user → Allow  

Comments appear as that user. Assign tickets to them.

### B) API token (quick dogfood)

1. https://id.atlassian.com/manage-profile/security/api-tokens  
2. Wizard stores token in keychain  
3. `[jira] auth = "token"` + `email` = that Atlassian account  

---

## GitHub auth options

### A) GitHub App (recommended / OSS default)

See [github-app-setup.md](./github-app-setup.md).

1. https://github.com/settings/apps/new  
2. Permissions: **Contents** R/W, **Pull requests** R/W, **Metadata** R  
3. Webhook can stay inactive for local dogfood  
4. Generate private key (`.pem`)  
5. **Install** on the target repo/org → copy Installation ID  
6. Wizard stores App ID, Installation ID, PEM at `~/.replaceme/github-app.pem`  
7. `[github] auth = "app"` → push/PR as `your-app[bot]`  

### B) `gh` / PAT (fallback)

```bash
gh auth login
# or: export GH_TOKEN=ghp_...
```

Set `[github] auth = "pat"` in the wizard.

---

## Daily use

```bash
pnpm replaceme serve
```

On a Jira issue **assigned to the bot**:

| Comment | Effect |
|---------|--------|
| `rm plan` | Draft plan (+ optional OpenCode refine) |
| `rm approve` | Implement → test → PR → review → Jira In Review |
| `rm reject` / `rm stop` | Cancel when allowed |
| `rm status` | State + PR URL |
| `rm resume` | Continue after failure |

**Merge stays human** on GitHub.

---

## Config & data layout

```text
~/.replaceme/
  config.toml          # non-secret
  github-app.pem       # GitHub App private key (0600)
  cursor.json          # comment watermarks
  runs/<KEY>.json      # FSM state
  plans/<KEY>.md
  logs/
```

Keychain service `replaceme`: Jira API token, OAuth secrets/refresh, GitHub App client secret.

---

## Verify

```bash
pnpm replaceme doctor
pnpm test
pnpm typecheck
```

Doctor should show green for `jira-api` and `github-app` (or `github-gh` if PAT).

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `unknown command: serv` | Use `serve` (typo alias exists too) |
| `poll: 0 open issue(s)` | Assign a non-Done issue to the bot user |
| `jira auth failed` | Re-run `auth-jira` or `auth` |
| `invalid credentials` on git push | `auth=app` needs valid PEM + install; restart `serve` after code updates |
| Plan ignores ticket | Ensure description has content; enable `plan_ai` |
| Two serves running | Kill all; start one `pnpm replaceme serve` |

---

## Related docs

| Doc | Topic |
|-----|--------|
| [bot-lifecycle.md](./bot-lifecycle.md) | Product model, FSM, roles |
| [github-app-setup.md](./github-app-setup.md) | GitHub App details |
| [jira-app-setup.md](./jira-app-setup.md) | Jira OAuth details |
| [eng-plan.md](./eng-plan.md) | Architecture |

---

## License

MIT (see repo root).
