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
| **OpenCode provider login** | `opencode auth login` — API key / OAuth for a model provider |
| **Jira Cloud** site + project | Ticket board |
| **GitHub** repo with write access | PRs |

Secrets never go in git. They live in the **OS keychain** and `~/.replaceme/*.pem`.  
OpenCode provider keys live in OpenCode’s own store (`~/.local/share/opencode/auth.json`), not ReplaceMe.

---

## Mental model

```
You                    ReplaceMe                         Systems
───                    ─────────                         ───────
Assign ticket    →     (poll Jira)
rpm approve      →     plan was already drafted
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

Interactive TUI via **@clack/prompts**:

| Action | How |
|--------|-----|
| Move | ↑ ↓ |
| Multi-select | **Space** toggle · Enter confirm |
| **Previous step** | Choose **← Back**, or type `back` / `..` / `<` in text fields |
| Cancel | Ctrl+C |
| Secrets | Masked input |

The wizard walks you through **9 steps**:

1. **Prerequisites** — Node, git, gh, OpenCode  
2. **Identity** — bot teammate vs personal dogfood  
3. **Workspace** — Jira site, project, emails, **GitHub owner/name** (managed clone), status  

4. **OpenCode worker** — binary, `opencode auth login`, pin model (`provider/model`)  
5. **Lifecycle policy** — plan AI, auto-plan, tests, auto-review  
6. **Jira auth** — OAuth app (recommended) or API token  
7. **GitHub** — install official **replacemebott** App (not your own)  
8. **Doctor** — live health check  
9. **Next steps** — how to run daily  

You can re-run `setup` anytime; Enter keeps existing defaults.

### OpenCode (required for plan + implement)

ReplaceMe runs headless:

```bash
opencode run --auto --dir <worktree> [-m provider/model] "<prompt>"
```

It does **not** use ACP (editor Agent Client Protocol).

| Need | How |
|------|-----|
| Binary | Install from https://opencode.ai — must be on `PATH` |
| Provider credentials | `opencode auth login` (wizard can launch this) |
| Model pin (optional) | Config `opencode_model = "xai/grok-4.5"` → passed as `-m` |

List models after login: `opencode models`  
List credentials: `opencode auth list`

### Control panel (recommended for day-to-day knobs)

```bash
pnpm replaceme config          # interactive TUI — model, plan_ai, tests, poll, OpenCode login
pnpm replaceme config show
pnpm replaceme config model xai/grok-4.5
pnpm replaceme config plan_ai on
```

Same settings can still be set from Jira with `rpm config …` if you prefer comments.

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

## GitHub — official App only

**Do not create your own GitHub App.** Everyone installs the same public App:

**Install:** https://github.com/apps/replacemebott/installations/new  

See [github-app-setup.md](./github-app-setup.md).

1. Install **replacemebott** on your account/org + target repos.  
2. In `replaceme setup` choose “Install official ReplaceMe App”.  
3. Confirm **Installation ID** (often auto-detected).  
4. Operator machines need the official PEM at `~/.replaceme/github-app.pem` (never in git).  
5. PRs appear as **`replacemebott[bot]`**.

### Dev fallback only

```bash
gh auth login
# wizard: "Temporary: gh / PAT only"
```

---

## Daily use

```bash
pnpm replaceme serve
```

On a Jira issue **assigned to the bot**:

| Comment | Effect |
|---------|--------|
| `rpm plan` | Draft plan (+ optional OpenCode refine) |
| `rpm approve` | Implement → test → PR → review → Jira In Review |
| `rpm reject` / `rpm stop` | Cancel when allowed |
| `rpm status` | State + PR URL |
| `rpm resume` | Continue after failure |
| `rpm config` | Show settings |
| `rpm config model provider/model` | Pin OpenCode model (`-m`) |
| `rpm config plan_ai\|auto_plan\|tests\|review on\|off` | Toggle lifecycle knobs |
| `rpm config poll 15` | Poll interval (seconds, ≥5) |
| `rpm help` | Command list |

**Merge stays human** on GitHub.

---

## Config & data layout

```text
~/.replaceme/
  config.toml          # non-secret (github_repo, opencode_model, …)
  github-app.pem       # GitHub App private key (0600)
  repos/<owner>/<name> # managed git clones (OpenCode works here)
  cursor.json          # comment watermarks
  runs/<KEY>.json      # FSM state
  plans/<KEY>.md
  logs/

~/.local/share/opencode/
  auth.json            # OpenCode provider credentials (managed by opencode auth)
```

**Workspace rule:** you do **not** pick a random absolute path. You set GitHub `owner/name` list(s):

```toml
github_repo = "org/frontend"                          # primary
github_repos = ["org/frontend", "org/backend", "org/api"]  # project allowlist
```

- Clones: `~/.replaceme/repos/<owner>/<name>`
- **Multi-repo tickets:** discovery from issue description + remote links, filtered by allowlist when set; otherwise full allowlist
- OpenCode gets a **bundle** of worktrees when more than one repo is involved
- **One PR per repo** that received commits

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
| `worker exited` / plan AI fails | `opencode auth login` + check `opencode_model` (`opencode models`) |
| doctor `opencode-auth` FAIL | No provider keys — wizard step 4 or `opencode auth login` |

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
