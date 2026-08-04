import type { Config } from "../config/load.js"
import { getJiraToken } from "../secrets/keychain.js"
import { jiraClient, type JiraClient } from "./client.js"
import { getValidAccessToken, type JiraOAuthApp } from "./oauth.js"

/** Build a Jira client from config (OAuth app or API token). */
export async function createJiraClient(cfg: Config): Promise<JiraClient> {
  if (cfg.jira.auth === "oauth") {
    if (!cfg.jira.client_id) {
      throw new Error("jira.auth=oauth requires jira.client_id — run `replaceme auth-jira`")
    }
    if (!cfg.jira.cloud_id) {
      throw new Error("jira.auth=oauth requires jira.cloud_id — run `replaceme auth-jira`")
    }
    const app: JiraOAuthApp = { client_id: cfg.jira.client_id }
    const access = await getValidAccessToken(app)
    return jiraClient({
      site: cfg.site,
      apiBase: `https://api.atlassian.com/ex/jira/${cfg.jira.cloud_id}`,
      auth: { kind: "bearer", accessToken: access },
    })
  }

  return jiraClient({
    site: cfg.site,
    auth: { kind: "basic", email: cfg.email, token: await getJiraToken() },
  })
}
