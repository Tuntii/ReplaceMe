import fs from "node:fs"
import crypto from "node:crypto"
import path from "node:path"
import { home } from "../store/runs.js"

export interface GitHubAppConfig {
  app_id: string
  installation_id: string
  /** absolute path to PEM; default ~/.replaceme/github-app.pem */
  private_key_path?: string
}

export function defaultPrivateKeyPath(): string {
  return path.join(home(), "github-app.pem")
}

export function resolvePrivateKeyPath(cfg: GitHubAppConfig): string {
  return cfg.private_key_path ?? defaultPrivateKeyPath()
}

export function readPrivateKeyPem(keyPath: string): string {
  if (!fs.existsSync(keyPath)) {
    throw new Error(`GitHub App private key missing: ${keyPath} — run \`replaceme auth-github\``)
  }
  const pem = fs.readFileSync(keyPath, "utf8")
  if (!pem.includes("BEGIN") || !pem.includes("PRIVATE KEY")) {
    throw new Error(`invalid PEM at ${keyPath}`)
  }
  return pem
}

/** Write PEM with mode 0600. */
export function writePrivateKeyPem(keyPath: string, pem: string): void {
  const cleaned = pem.trim() + "\n"
  if (!cleaned.includes("BEGIN") || !cleaned.includes("PRIVATE KEY")) {
    throw new Error("paste a full PKCS#1/PKCS#8 PEM (BEGIN … PRIVATE KEY)")
  }
  fs.mkdirSync(path.dirname(keyPath), { recursive: true })
  fs.writeFileSync(keyPath, cleaned, { mode: 0o600 })
  try {
    fs.chmodSync(keyPath, 0o600)
  } catch {
    // windows may ignore
  }
}

function b64url(buf: Buffer | string): string {
  const b = typeof buf === "string" ? Buffer.from(buf) : buf
  return b.toString("base64url")
}

/** GitHub App JWT (RS256), valid ~9 minutes. */
export function createAppJwt(appId: string, privateKeyPem: string, now = Math.floor(Date.now() / 1000)): string {
  const header = { alg: "RS256", typ: "JWT" }
  const payload = {
    iat: now - 60,
    exp: now + 9 * 60,
    iss: appId,
  }
  const h = b64url(JSON.stringify(header))
  const p = b64url(JSON.stringify(payload))
  const data = `${h}.${p}`
  const key = crypto.createPrivateKey(privateKeyPem)
  const sig = crypto.sign("RSA-SHA256", Buffer.from(data), key)
  return `${data}.${b64url(sig)}`
}

export interface InstallationToken {
  token: string
  expires_at: string
}

/** List installations for this App (requires App JWT / private key). */
export async function listAppInstallations(
  cfg: Pick<GitHubAppConfig, "app_id" | "private_key_path">,
  opts?: { privateKeyPem?: string; fetchImpl?: typeof fetch },
): Promise<{ id: string; account: string; html_url?: string }[]> {
  const pem =
    opts?.privateKeyPem ??
    readPrivateKeyPem(cfg.private_key_path ?? defaultPrivateKeyPath())
  const jwt = createAppJwt(cfg.app_id, pem)
  const fetchFn = opts?.fetchImpl ?? fetch
  const res = await fetchFn("https://api.github.com/app/installations?per_page=100", {
    headers: {
      authorization: `Bearer ${jwt}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "replaceme",
    },
  })
  if (!res.ok) {
    throw new Error(`list installations failed (${res.status}): ${(await res.text()).slice(0, 300)}`)
  }
  const json = (await res.json()) as {
    id: number
    account: { login: string }
    html_url?: string
  }[]
  return (Array.isArray(json) ? json : []).map((i) => ({
    id: String(i.id),
    account: i.account.login,
    html_url: i.html_url,
  }))
}

/** Exchange App JWT for an installation access token. */
export async function createInstallationToken(
  cfg: GitHubAppConfig,
  opts?: { privateKeyPem?: string; fetchImpl?: typeof fetch },
): Promise<InstallationToken> {
  const pem = opts?.privateKeyPem ?? readPrivateKeyPem(resolvePrivateKeyPath(cfg))
  const jwt = createAppJwt(cfg.app_id, pem)
  const fetchFn = opts?.fetchImpl ?? fetch
  const res = await fetchFn(
    `https://api.github.com/app/installations/${cfg.installation_id}/access_tokens`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${jwt}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "replaceme",
      },
    },
  )
  if (!res.ok) {
    const body = (await res.text()).slice(0, 400)
    throw new Error(`GitHub installation token failed (${res.status}): ${body}`)
  }
  const json = (await res.json()) as { token: string; expires_at: string }
  return { token: json.token, expires_at: json.expires_at }
}

/** Smoke-test: list repos visible to the installation. */
export async function listInstallationRepos(
  token: string,
  opts?: { fetchImpl?: typeof fetch },
): Promise<{ full_name: string }[]> {
  const fetchFn = opts?.fetchImpl ?? fetch
  const res = await fetchFn("https://api.github.com/installation/repositories?per_page=30", {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "replaceme",
    },
  })
  if (!res.ok) {
    throw new Error(`list installation repos failed (${res.status}): ${(await res.text()).slice(0, 300)}`)
  }
  const json = (await res.json()) as { repositories: { full_name: string }[] }
  return json.repositories ?? []
}

export function hasPrivateKeyConfigured(cfg: GitHubAppConfig): boolean {
  return fs.existsSync(resolvePrivateKeyPath(cfg))
}
