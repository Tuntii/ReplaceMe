# GitHub App setup (credentials first)

With `[github] auth = "app"`, push / PR / review use **installation tokens** (acts as `replacemebott[bot]`).  
`auth = "pat"` falls back to ambient `gh` / `GH_TOKEN`.

## Why App (OSS)

Users **Install** ReplaceMe on their org/repo. No shared fake GitHub user.

| Mode | Use |
|------|-----|
| `github.auth = "pat"` | Dogfood now (`gh auth`) |
| `github.auth = "app"` | Later: installation token for API as `ReplaceMe[bot]` |

## Create the App (self-hosted)

### Option A — UI

1. https://github.com/settings/apps/new (or org → Settings → Developer settings → GitHub Apps)
2. Name: `ReplaceMe` (or `ReplaceMe (your-org)`)
3. Homepage: your fork / docs URL
4. Webhook: uncheck Active for now (no public URL required for credential dogfood)
5. Permissions:
   - **Repository → Contents:** Read & write  
   - **Repository → Pull requests:** Read & write  
   - **Repository → Metadata:** Read  
6. Create App → note **App ID**
7. **Generate a private key** → download `.pem`
8. **Install App** → select repos → note **Installation ID**  
   (URL: `https://github.com/settings/installations/<ID>` or org equivalent)

### Option B — Manifest

Use [`github-app.manifest.json`](./github-app.manifest.json) with GitHub’s manifest flow  
https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest

## Store credentials

```bash
# requires existing config from setup
pnpm replaceme auth-github
```

Prompts for:

- App ID  
- Installation ID  
- PEM path (default `~/.replaceme/github-app.pem`)  
- Paste PEM, end with a line `END`  

Then optionally mints an installation token and lists visible repos.

## Config shape

```toml
[github]
auth = "app"                 # primary: installation tokens
app_id = "123456"
installation_id = "12345678"
private_key_path = "/home/you/.replaceme/github-app.pem"
# auth = "pat"               # fallback: gh CLI
```

Never commit the PEM. File mode should be `0600`.

## Verify

```bash
pnpm replaceme doctor
```

Expect something like:

```
OK   github-app   App … · install … · N repo(s) · auth=pat (runtime still gh until primary)
```

## Later (not this slice)

- Set `auth = "app"`
- Wire `git push` / PR create / review through installation tokens
- Optional webhooks when you have a public URL
