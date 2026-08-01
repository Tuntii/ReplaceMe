const SERVICE = "replaceme"
const ACCOUNT = "jira_api_token"

/** Env wins (CI / no keyring daemon); otherwise OS keychain. Never plain config. */
export async function getJiraToken(): Promise<string> {
  const env = process.env.JIRA_API_TOKEN
  if (env) return env
  try {
    const { Entry } = await import("@napi-rs/keyring")
    const token = new Entry(SERVICE, ACCOUNT).getPassword()
    if (token) return token
  } catch {
    // fall through to the error below
  }
  throw new Error("no Jira token — run `replaceme auth` or set JIRA_API_TOKEN")
}

export async function setJiraToken(token: string): Promise<void> {
  const { Entry } = await import("@napi-rs/keyring")
  new Entry(SERVICE, ACCOUNT).setPassword(token)
}
