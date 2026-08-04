const SERVICE = "replaceme"
const ACCOUNT_JIRA = "jira_api_token"
const ACCOUNT_GH_CLIENT_SECRET = "github_app_client_secret"
const ACCOUNT_JIRA_OAUTH_SECRET = "jira_oauth_client_secret"
const ACCOUNT_JIRA_OAUTH_REFRESH = "jira_oauth_refresh_token"
const ACCOUNT_JIRA_OAUTH_ACCESS = "jira_oauth_access_token"

async function keyringGet(account: string): Promise<string | undefined> {
  try {
    const { Entry } = await import("@napi-rs/keyring")
    return new Entry(SERVICE, account).getPassword() || undefined
  } catch {
    return undefined
  }
}

async function keyringSet(account: string, value: string): Promise<void> {
  const { Entry } = await import("@napi-rs/keyring")
  new Entry(SERVICE, account).setPassword(value)
}

/** Env wins (CI / no keyring daemon); otherwise OS keychain. Never plain config. */
export async function getJiraToken(): Promise<string> {
  const env = process.env.JIRA_API_TOKEN
  if (env) return env
  const token = await keyringGet(ACCOUNT_JIRA)
  if (token) return token
  throw new Error("no Jira token — run `replaceme setup` / `replaceme auth` or set JIRA_API_TOKEN")
}

/** True if env or keychain already has a token (does not throw). */
export async function hasJiraToken(): Promise<boolean> {
  if (process.env.JIRA_API_TOKEN) return true
  return Boolean(await keyringGet(ACCOUNT_JIRA))
}

export async function setJiraToken(token: string): Promise<void> {
  await keyringSet(ACCOUNT_JIRA, token)
}

/** GitHub App OAuth client secret (for future user OAuth; not needed for installation tokens). */
export async function getGithubAppClientSecret(): Promise<string | undefined> {
  return process.env.GITHUB_APP_CLIENT_SECRET ?? (await keyringGet(ACCOUNT_GH_CLIENT_SECRET))
}

export async function setGithubAppClientSecret(secret: string): Promise<void> {
  await keyringSet(ACCOUNT_GH_CLIENT_SECRET, secret)
}

export async function hasGithubAppClientSecret(): Promise<boolean> {
  return Boolean(await getGithubAppClientSecret())
}

// ── Jira OAuth 2.0 (3LO) ─────────────────────────────────────────────

export async function getJiraOAuthClientSecret(): Promise<string | undefined> {
  return process.env.JIRA_OAUTH_CLIENT_SECRET ?? (await keyringGet(ACCOUNT_JIRA_OAUTH_SECRET))
}

export async function setJiraOAuthClientSecret(secret: string): Promise<void> {
  await keyringSet(ACCOUNT_JIRA_OAUTH_SECRET, secret)
}

export async function getJiraOAuthRefresh(): Promise<string | undefined> {
  return process.env.JIRA_OAUTH_REFRESH_TOKEN ?? (await keyringGet(ACCOUNT_JIRA_OAUTH_REFRESH))
}

export async function setJiraOAuthRefresh(token: string): Promise<void> {
  await keyringSet(ACCOUNT_JIRA_OAUTH_REFRESH, token)
}

/** access token stored as `token|expiresAtMs` */
export async function getJiraOAuthAccess(): Promise<{ token: string; expiresAtMs: number } | undefined> {
  const raw = process.env.JIRA_OAUTH_ACCESS_TOKEN ?? (await keyringGet(ACCOUNT_JIRA_OAUTH_ACCESS))
  if (!raw) return undefined
  const pipe = raw.lastIndexOf("|")
  if (pipe < 0) return { token: raw, expiresAtMs: 0 }
  const token = raw.slice(0, pipe)
  const expiresAtMs = Number(raw.slice(pipe + 1)) || 0
  return { token, expiresAtMs }
}

export async function setJiraOAuthAccess(token: string, expiresInSec: number): Promise<void> {
  const expiresAtMs = Date.now() + expiresInSec * 1000
  await keyringSet(ACCOUNT_JIRA_OAUTH_ACCESS, `${token}|${expiresAtMs}`)
}

export async function hasJiraOAuthSession(): Promise<boolean> {
  return Boolean(await getJiraOAuthRefresh())
}
