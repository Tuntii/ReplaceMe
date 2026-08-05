#!/usr/bin/env node
/**
 * ReplaceMe GitHub App gateway (operator host).
 *
 * Public (browser):
 *   GET  /replaceme/github/install   → redirect to GitHub App install
 *   GET  /replaceme/github/callback  → GitHub Setup URL lands here
 *   GET  /replaceme/healthz
 *
 * Internal (Bearer REPLACEME_AUTH_SECRET, for your workers only):
 *   POST /replaceme/v1/github/installation-token  { installation_id }
 *   GET  /replaceme/v1/installations
 *
 * PEM never leaves this host. Users only Install → callback.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"

const PORT = Number(process.env.PORT || 8788)
const APP_ID = process.env.GITHUB_APP_ID || "4486906"
const APP_SLUG = process.env.GITHUB_APP_SLUG || "replacemebott"
const PEM_PATH = process.env.GITHUB_APP_PEM_PATH || "/opt/replaceme-auth/github-app.pem"
const AUTH_SECRET = process.env.REPLACEME_AUTH_SECRET || ""
const DATA_DIR = process.env.DATA_DIR || "/opt/replaceme-auth/data"
const INSTALLS_PATH = path.join(DATA_DIR, "installations.json")
const PUBLIC_BASE = (process.env.PUBLIC_BASE || "https://tuntii.com/replaceme").replace(/\/$/, "")
const INSTALL_URL =
  process.env.GITHUB_INSTALL_URL || `https://github.com/apps/${APP_SLUG}/installations/new`

if (!AUTH_SECRET || AUTH_SECRET.length < 16) {
  console.error("REPLACEME_AUTH_SECRET required (min 16 chars)")
  process.exit(1)
}

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })

function b64url(buf) {
  return Buffer.from(buf).toString("base64url")
}

function createAppJwt(appId, privateKeyPem, now = Math.floor(Date.now() / 1000)) {
  const header = { alg: "RS256", typ: "JWT" }
  const payload = { iat: now - 60, exp: now + 9 * 60, iss: appId }
  const h = b64url(JSON.stringify(header))
  const p = b64url(JSON.stringify(payload))
  const data = `${h}.${p}`
  const key = crypto.createPrivateKey(privateKeyPem)
  const sig = crypto.sign("RSA-SHA256", Buffer.from(data), key)
  return `${data}.${b64url(sig)}`
}

function readPem() {
  if (!fs.existsSync(PEM_PATH)) throw new Error(`PEM missing: ${PEM_PATH}`)
  const pem = fs.readFileSync(PEM_PATH, "utf8")
  if (!pem.includes("BEGIN") || !pem.includes("PRIVATE KEY")) {
    throw new Error("invalid PEM")
  }
  return pem
}

function loadInstalls() {
  try {
    return JSON.parse(fs.readFileSync(INSTALLS_PATH, "utf8"))
  } catch {
    return { installations: {} }
  }
}

function saveInstalls(data) {
  const tmp = `${INSTALLS_PATH}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  fs.renameSync(tmp, INSTALLS_PATH)
}

function authOk(req) {
  const h = req.headers.authorization || ""
  const m = /^Bearer\s+(.+)$/i.exec(h)
  if (!m) return false
  const a = Buffer.from(m[1])
  const b = Buffer.from(AUTH_SECRET)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

async function fetchInstallation(installationId) {
  const jwt = createAppJwt(APP_ID, readPem())
  const res = await fetch(`https://api.github.com/app/installations/${installationId}`, {
    headers: {
      authorization: `Bearer ${jwt}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "replaceme-auth",
    },
  })
  const text = await res.text()
  if (!res.ok) {
    const err = new Error(`github install ${res.status}: ${text.slice(0, 300)}`)
    err.status = res.status
    throw err
  }
  return JSON.parse(text)
}

async function mintInstallationToken(installationId) {
  const jwt = createAppJwt(APP_ID, readPem())
  const res = await fetch(
    `https://api.github.com/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${jwt}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "replaceme-auth",
      },
    },
  )
  const text = await res.text()
  if (!res.ok) {
    const err = new Error(`github ${res.status}: ${text.slice(0, 300)}`)
    err.status = res.status
    throw err
  }
  return JSON.parse(text)
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on("data", (c) => chunks.push(c))
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8") || "{}"
        resolve(JSON.parse(raw))
      } catch (e) {
        reject(e)
      }
    })
    req.on("error", reject)
  })
}

function htmlPage(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center;
      font: 16px/1.5 ui-sans-serif, system-ui, sans-serif;
      background: #0f1115; color: #e8eaed;
    }
    main {
      width: min(28rem, calc(100% - 2rem));
      padding: 1.75rem 1.5rem;
      border: 1px solid #2a2f3a;
      border-radius: 12px;
      background: #161a22;
    }
    h1 { font-size: 1.15rem; margin: 0 0 0.75rem; font-weight: 600; }
    p { margin: 0.4rem 0; color: #b4b9c3; }
    code {
      font: 13px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
      color: #d7dbe3; background: #0c0e13; padding: 0.1rem 0.35rem; border-radius: 4px;
    }
    a { color: #8ab4f8; }
    .ok { color: #81c995; }
    .err { color: #f28b82; }
  </style>
</head>
<body><main>${body}</main></body>
</html>`
}

function normalizePath(pathname) {
  // accept both /replaceme/... (nginx) and bare paths (local)
  if (pathname.startsWith("/replaceme/")) return pathname.slice("/replaceme".length) || "/"
  return pathname
}

async function recordInstallation(installationId, setupAction, state) {
  let meta = {
    id: installationId,
    setup_action: setupAction || "install",
    state: state || null,
    recorded_at: new Date().toISOString(),
  }
  try {
    const inst = await fetchInstallation(installationId)
    meta = {
      ...meta,
      account: inst.account?.login ?? null,
      account_type: inst.account?.type ?? null,
      target_type: inst.target_type ?? null,
      repository_selection: inst.repository_selection ?? null,
      html_url: inst.html_url ?? null,
      app_slug: inst.app_slug ?? APP_SLUG,
      permissions: inst.permissions ?? null,
    }
  } catch (e) {
    meta.fetch_error = String(e.message || e)
  }
  const data = loadInstalls()
  data.installations[installationId] = {
    ...(data.installations[installationId] || {}),
    ...meta,
  }
  saveInstalls(data)
  return data.installations[installationId]
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`)
  const p = normalizePath(url.pathname)

  try {
    if (req.method === "GET" && (p === "/healthz" || p === "/")) {
      if (p === "/") {
        res.writeHead(302, { location: `${PUBLIC_BASE}/github/install` })
        res.end()
        return
      }
      res.writeHead(200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({
          ok: true,
          service: "replaceme-github-auth",
          mode: "callback",
          install: `${PUBLIC_BASE}/github/install`,
          callback: `${PUBLIC_BASE}/github/callback`,
        }),
      )
      return
    }

    // Public: start install
    if (req.method === "GET" && p === "/github/install") {
      const state = url.searchParams.get("state") || crypto.randomBytes(12).toString("hex")
      const dest = new URL(INSTALL_URL)
      dest.searchParams.set("state", state)
      res.writeHead(302, { location: dest.toString() })
      res.end()
      return
    }

    // Public: GitHub Setup URL callback
    // https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party#installing-a-github-app
    if (req.method === "GET" && p === "/github/callback") {
      const installationId = String(url.searchParams.get("installation_id") || "").trim()
      const setupAction = String(url.searchParams.get("setup_action") || "").trim()
      const state = url.searchParams.get("state")

      if (!/^\d+$/.test(installationId)) {
        res.writeHead(400, { "content-type": "text/html; charset=utf-8" })
        res.end(
          htmlPage(
            "ReplaceMe — install incomplete",
            `<h1 class="err">No installation_id</h1>
             <p>Open <a href="${PUBLIC_BASE}/github/install">install</a> and finish the GitHub flow.</p>
             <p>Also set the App <strong>Setup URL</strong> to:<br/><code>${PUBLIC_BASE}/github/callback</code></p>`,
          ),
        )
        return
      }

      const rec = await recordInstallation(installationId, setupAction, state)
      const account = rec.account ? `@${rec.account}` : "account"
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      res.end(
        htmlPage(
          "ReplaceMe — GitHub connected",
          `<h1 class="ok">GitHub App installed</h1>
           <p>${account} · installation <code>${installationId}</code></p>
           <p>PRs will open as <code>${APP_SLUG}[bot]</code>.</p>
           <p>You can close this tab. In ReplaceMe, run setup / assign the bot in Jira.</p>`,
        ),
      )
      return
    }

    // Internal: list recorded installs
    if (req.method === "GET" && p === "/v1/installations") {
      if (!authOk(req)) {
        res.writeHead(401, { "content-type": "application/json" })
        res.end(JSON.stringify({ error: "unauthorized" }))
        return
      }
      const data = loadInstalls()
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ installations: Object.values(data.installations) }))
      return
    }

    // Internal: mint token for workers (not for end users)
    if (req.method === "POST" && p === "/v1/github/installation-token") {
      if (!authOk(req)) {
        res.writeHead(401, { "content-type": "application/json" })
        res.end(JSON.stringify({ error: "unauthorized" }))
        return
      }
      const body = await readJson(req)
      const installation_id = String(body.installation_id || "").trim()
      if (!/^\d+$/.test(installation_id)) {
        res.writeHead(400, { "content-type": "application/json" })
        res.end(JSON.stringify({ error: "installation_id required (numeric)" }))
        return
      }
      const tok = await mintInstallationToken(installation_id)
      // best-effort refresh metadata
      try {
        await recordInstallation(installation_id, "token_mint", null)
      } catch {
        /* ignore */
      }
      res.writeHead(200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({
          token: tok.token,
          expires_at: tok.expires_at,
          installation_id,
        }),
      )
      return
    }

    res.writeHead(404, { "content-type": "application/json" })
    res.end(JSON.stringify({ error: "not found" }))
  } catch (e) {
    const status = e.status && e.status < 500 ? e.status : 500
    res.writeHead(status, { "content-type": "application/json" })
    res.end(JSON.stringify({ error: String(e.message || e) }))
  }
})

server.listen(PORT, "127.0.0.1", () => {
  console.log(
    `replaceme-github-auth 127.0.0.1:${PORT} callback=${PUBLIC_BASE}/github/callback app_id=${APP_ID}`,
  )
})
