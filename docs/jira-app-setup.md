# Jira “app” setup (OAuth 2.0 3LO)

## Can it be a real Jira Marketplace app?

| Option | Feels like install? | Fits self-hosted OpenCode? |
|--------|---------------------|----------------------------|
| **Forge** | Yes (Marketplace) | Weak — code runs on Atlassian; your laptop worker is separate |
| **Connect** | Yes | Needs public HTTPS host |
| **OAuth 2.0 (3LO) app** | “Authorize ReplaceMe” | **Best for OSS self-hosted** |
| API token + bot user | No | Simplest dogfood |

**ReplaceMe uses OAuth 2.0 (3LO)** as the product-shaped Jira integration: you register an Atlassian developer app, user (or bot account) authorizes once in the browser, tokens live in the OS keychain.

Comments / transitions appear as the **user who authorized**. For a bot identity on the board, create a bot Atlassian user and complete OAuth **while logged in as that bot**.

## Create the app

1. https://developer.atlassian.com/console/myapps/ → **Create** → **OAuth 2.0 integration**
2. Name: `ReplaceMe`
3. **Permissions** → Jira API → add scopes:
   - `read:jira-work`
   - `write:jira-work`
   - `read:jira-user`
   - `read:me`
   - `offline_access` (refresh tokens)
4. **Authorization** → Callback URL:

   ```text
   http://127.0.0.1:8787/callback
   ```

   (Local loopback — no public callback server required for dogfood.)

5. Copy **Client ID** + **Client secret**

## Connect

```bash
pnpm replaceme auth-jira
# paste client id + secret
# browser opens → log in as the **bot** Atlassian user → Allow
```

This writes:

```toml
[jira]
auth = "oauth"
client_id = "..."
cloud_id = "..."   # from accessible-resources
```

Secrets (keychain only): client secret, refresh token, access token.

## Runtime

`createJiraClient(cfg)` uses:

- `auth=oauth` → Bearer token + `https://api.atlassian.com/ex/jira/{cloud_id}/…`
- `auth=token` → Basic email + API token (fallback: `replaceme auth`)

## Fallback

```toml
[jira]
auth = "token"
```

```bash
pnpm replaceme auth   # API token for cfg.email
```

## Callback note

Same as GitHub: local OAuth uses **loopback callback**. Production SaaS later can use `https://app.example.com/oauth/jira/callback`. Forge is a different product track if you want Marketplace hosting.
