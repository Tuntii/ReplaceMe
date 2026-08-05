# GitHub App — official ReplaceMe only

## Rule

**Everyone installs the same public App.**  
Do **not** create your own GitHub App for ReplaceMe.

| | |
|--|--|
| App | [replacemebott](https://github.com/apps/replacemebott) |
| Install | https://github.com/apps/replacemebott/installations/new |
| PR author | `replacemebott[bot]` |

Creating a private fork-app is unsupported and breaks the product model.

---

## Two different steps (do not mix them up)

| Step | Who | What GitHub gives you |
|------|-----|------------------------|
| **A. Install** | Anyone | App appears on your org/repos. URL ends with `/installations/<ID>` |
| **B. Private key (PEM)** | App **owner / operator** only | `.pem` file downloaded when the App was **created** — **not** shown after Install |

Local `replaceme serve` needs **both** to push as `replacemebott[bot]`:

1. App installed on the target repos  
2. Official private key on the machine at `~/.replaceme/github-app.pem`

If you only Install and have no PEM, the wizard will offer **gh/PAT dogfood** instead (PRs as you, not the bot).

---

## What users do

1. Open **https://tuntii.com/replaceme/github/install** (or the App install URL above).  
2. Pick org + repos on GitHub.  
3. GitHub redirects to the Setup URL callback — done. No PEM, no Installation ID typing.

Local dogfood (operator machine still running `replaceme serve`):

1. App installed on the target repos (callback records it).  
2. Official PEM only on the **operator / host** that mints tokens.  
3. `pnpm replaceme setup` / `auth-github` if you still run the bot locally with PEM.

---

## Operator gateway (tuntii.com)

Hosted service: `services/github-auth/` on hostlab behind `https://tuntii.com/replaceme/`.

| Path | Who | Purpose |
|------|-----|---------|
| `GET /replaceme/github/install` | Public | Redirect → GitHub Install |
| `GET /replaceme/github/callback` | Public | **GitHub App Setup URL** — saves `installation_id` |
| `GET /replaceme/healthz` | Public | Health |
| `POST /replaceme/v1/github/installation-token` | Internal Bearer | Workers mint `ghs_…` (secret never for end users) |

**GitHub App settings (owner):**

- **Setup URL:** `https://tuntii.com/replaceme/github/callback`  
- **Redirect on update:** optional, same callback  
- PEM only on hostlab (`/opt/replaceme-auth/github-app.pem`)

---

## What operators hold (not in git)

Minting installation tokens requires the **official App private key** on the gateway/worker host only.

| Location | Use |
|----------|-----|
| hostlab `/opt/replaceme-auth/github-app.pem` | Production gateway |
| `~/.replaceme/github-app.pem` | Local dogfood only |
| Never the git repo | Private key must not be committed |

- **End users:** only Install via callback.  
- **Workers:** mint via internal secret, never expose PEM.

Config always pins official ids:

```toml
[github]
auth = "app"
app_id = "4486906"
client_id = "Iv23liyhZlT7wVeCuEVR"
app_slug = "replacemebott"
installation_id = "YOUR_INSTALL_ID"
private_key_path = "/home/you/.replaceme/github-app.pem"
```

(`app_id` / `client_id` / `slug` are fixed in code via `src/github/official-app.ts`.)

---

## Permissions (official App)

- **Contents:** Read & write  
- **Pull requests:** Read & write  
- **Metadata:** Read  

Webhook may stay inactive for pure local poll dogfood.

---

## Fallback (dev only)

```toml
[github]
auth = "pat"
```

```bash
gh auth login
```

Not recommended for normal use — PRs will not be `replacemebott[bot]`.

---

## Verify

```bash
pnpm replaceme doctor
```

Expect:

```text
OK  github-runtime   auth=app · PRs as GitHub App (replacemebott)
OK  github-app       official replacemebott · install … · N repo(s)
```
