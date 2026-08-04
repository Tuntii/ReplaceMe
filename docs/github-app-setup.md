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

## What users do

1. Open the **install** URL above.  
2. Choose account/org and the repos ReplaceMe may push to.  
3. Run:

   ```bash
   pnpm replaceme setup
   # or: pnpm replaceme auth-github
   ```

4. Confirm **Installation ID** (wizard often auto-detects if the operator PEM is present).

Installation ID appears in:

```text
https://github.com/settings/installations/<ID>
# or org → Settings → GitHub Apps → Configure
```

---

## What operators hold (not in git)

Minting installation tokens requires the **official App private key**.

| Location | Use |
|----------|-----|
| `~/.replaceme/github-app.pem` | Default path (mode `0600`) |
| Never the git repo | Private key must not be committed |

- **Publisher / self-hosted operator:** place the PEM on the machine that runs `replaceme serve`.  
- **End users of a future hosted service:** only Install; token minting stays on the operator side.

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
