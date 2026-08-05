import crypto from "node:crypto"
import http from "node:http"
import { spawn } from "node:child_process"
import {
  getJiraOAuthAccess,
  getJiraOAuthClientSecret,
  getJiraOAuthRefresh,
  setJiraOAuthAccess,
  setJiraOAuthClientSecret,
  setJiraOAuthRefresh,
} from "../secrets/keychain.js"

/** Classic Jira Cloud scopes for plan/comment/transition + offline refresh. */
export const JIRA_OAUTH_SCOPES = [
  "read:jira-work",
  "write:jira-work",
  "read:jira-user",
  "read:me",
  "offline_access",
].join(" ")

export const DEFAULT_REDIRECT_PORT = 8787
export const DEFAULT_REDIRECT_URI = `http://127.0.0.1:${DEFAULT_REDIRECT_PORT}/callback`

export interface JiraOAuthApp {
  client_id: string
  /** if omitted, loaded from keychain / env */
  client_secret?: string
  redirect_uri?: string
}

export function authorizeUrl(app: JiraOAuthApp, state: string): string {
  const redirect = app.redirect_uri ?? DEFAULT_REDIRECT_URI
  const q = new URLSearchParams({
    audience: "api.atlassian.com",
    client_id: app.client_id,
    scope: JIRA_OAUTH_SCOPES,
    redirect_uri: redirect,
    state,
    response_type: "code",
    prompt: "consent",
  })
  return `https://auth.atlassian.com/authorize?${q}`
}

interface TokenResponse {
  access_token: string
  expires_in: number
  refresh_token?: string
  scope?: string
  token_type?: string
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch("https://auth.atlassian.com/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    throw new Error(`jira oauth token failed (${res.status}): ${(await res.text()).slice(0, 400)}`)
  }
  return (await res.json()) as TokenResponse
}

export async function exchangeCode(
  app: JiraOAuthApp,
  code: string,
): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
  const secret = app.client_secret ?? (await getJiraOAuthClientSecret())
  if (!secret) throw new Error("missing Jira OAuth client secret")
  return tokenRequest({
    grant_type: "authorization_code",
    client_id: app.client_id,
    client_secret: secret,
    code,
    redirect_uri: app.redirect_uri ?? DEFAULT_REDIRECT_URI,
  })
}

export async function refreshAccessToken(
  app: JiraOAuthApp,
  refreshToken: string,
): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
  const secret = app.client_secret ?? (await getJiraOAuthClientSecret())
  if (!secret) throw new Error("missing Jira OAuth client secret")
  return tokenRequest({
    grant_type: "refresh_token",
    client_id: app.client_id,
    client_secret: secret,
    refresh_token: refreshToken,
  })
}

export interface AccessibleResource {
  id: string
  url: string
  name: string
  scopes: string[]
  avatarUrl?: string
}

export async function listAccessibleResources(accessToken: string): Promise<AccessibleResource[]> {
  const res = await fetch("https://api.atlassian.com/oauth/token/accessible-resources", {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
    },
  })
  if (!res.ok) {
    throw new Error(`accessible-resources failed (${res.status}): ${(await res.text()).slice(0, 300)}`)
  }
  return (await res.json()) as AccessibleResource[]
}

/** Pick cloud id matching config site URL. */
export function matchCloudId(resources: AccessibleResource[], site: string): string | undefined {
  const norm = site.replace(/\/+$/, "").toLowerCase()
  const hit = resources.find((r) => r.url.replace(/\/+$/, "").toLowerCase() === norm)
  return hit?.id ?? resources[0]?.id
}

/**
 * Valid access token (refresh if needed).
 * `force: true` always hits the refresh endpoint (e.g. after Jira 401 while
 * the local expiry clock still thought the token was good).
 */
export async function getValidAccessToken(
  app: JiraOAuthApp,
  opts?: { force?: boolean },
): Promise<string> {
  if (!opts?.force) {
    const cached = await getJiraOAuthAccess()
    if (cached && cached.expiresAtMs > Date.now() + 60_000) {
      return cached.token
    }
  }
  const refresh = await getJiraOAuthRefresh()
  if (!refresh) {
    throw new Error("no Jira OAuth session — run `replaceme auth-jira`")
  }
  const tok = await refreshAccessToken(app, refresh)
  await setJiraOAuthAccess(tok.access_token, tok.expires_in)
  // Atlassian may rotate refresh tokens — always persist if present
  if (tok.refresh_token) await setJiraOAuthRefresh(tok.refresh_token)
  return tok.access_token
}

export async function storeOAuthSession(
  access: string,
  expiresIn: number,
  refresh?: string,
): Promise<void> {
  await setJiraOAuthAccess(access, expiresIn)
  if (refresh) await setJiraOAuthRefresh(refresh)
}

export async function storeClientSecret(secret: string): Promise<void> {
  await setJiraOAuthClientSecret(secret)
}

/**
 * Local loopback OAuth: open browser, catch code on 127.0.0.1, exchange tokens.
 */
export async function runLocalOAuthLogin(app: JiraOAuthApp): Promise<{
  access_token: string
  refresh_token?: string
  expires_in: number
}> {
  const redirect = app.redirect_uri ?? DEFAULT_REDIRECT_URI
  const port = Number(new URL(redirect).port || DEFAULT_REDIRECT_PORT)
  const state = crypto.randomBytes(16).toString("hex")
  const url = authorizeUrl(app, state)

  const code = await new Promise<string>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const u = new URL(req.url ?? "/", `http://127.0.0.1:${port}`)
        if (u.pathname !== "/callback") {
          res.writeHead(404)
          res.end("not found")
          return
        }
        const err = u.searchParams.get("error")
        if (err) {
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" })
          res.end(`<h1>OAuth error</h1><p>${err}</p>`)
          server.close()
          reject(new Error(`oauth error: ${err}`))
          return
        }
        const st = u.searchParams.get("state")
        const c = u.searchParams.get("code")
        if (st !== state || !c) {
          res.writeHead(400)
          res.end("invalid state/code")
          server.close()
          reject(new Error("invalid oauth callback"))
          return
        }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
        res.end(
          "<h1>ReplaceMe connected</h1><p>You can close this tab and return to the terminal.</p>",
        )
        server.close()
        resolve(c)
      } catch (e) {
        reject(e)
      }
    })
    server.listen(port, "127.0.0.1", () => {
      console.log(`listening for OAuth callback on ${redirect}`)
      console.log(`open: ${url}`)
      try {
        spawn("xdg-open", [url], { stdio: "ignore", detached: true }).unref()
      } catch {
        // user can open manually
      }
    })
    server.on("error", reject)
    setTimeout(() => {
      server.close()
      reject(new Error("oauth timeout (5 min) — try again"))
    }, 5 * 60_000)
  })

  return exchangeCode(app, code)
}
