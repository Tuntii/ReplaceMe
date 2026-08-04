import type { Config } from "../config/load.js"
import {
  createInstallationToken,
  defaultPrivateKeyPath,
  resolvePrivateKeyPath,
  type GitHubAppConfig,
} from "./app-auth.js"
import { OFFICIAL_GITHUB_APP } from "./official-app.js"

let tokenCache: { token: string; expiresAtMs: number; installationId: string } | undefined

export function clearInstallationTokenCache(): void {
  tokenCache = undefined
}

/** Always prefer the official ReplaceMe app ids; config may only override installation. */
export function resolveGithubAppIds(cfg: Config): {
  app_id: string
  client_id: string
  app_slug: string
  installation_id?: string
  private_key_path: string
} {
  return {
    app_id: OFFICIAL_GITHUB_APP.app_id,
    client_id: OFFICIAL_GITHUB_APP.client_id,
    app_slug: OFFICIAL_GITHUB_APP.app_slug,
    installation_id: cfg.github.installation_id,
    private_key_path: cfg.github.private_key_path ?? defaultPrivateKeyPath(),
  }
}

function appCfgFrom(cfg: Config): GitHubAppConfig {
  const ids = resolveGithubAppIds(cfg)
  if (!ids.installation_id) {
    throw new Error(
      `github.auth=app requires installation_id — install ${OFFICIAL_GITHUB_APP.html_url} then run setup / auth-github`,
    )
  }
  return {
    app_id: ids.app_id,
    installation_id: ids.installation_id,
    private_key_path: resolvePrivateKeyPath({
      app_id: ids.app_id,
      installation_id: ids.installation_id,
      private_key_path: ids.private_key_path,
    }),
  }
}

/** Installation access token (cached until ~1 min before expiry). */
export async function getInstallationAccessToken(cfg: Config): Promise<string> {
  const app = appCfgFrom(cfg)
  const now = Date.now()
  if (
    tokenCache &&
    tokenCache.installationId === app.installation_id &&
    tokenCache.expiresAtMs > now + 60_000
  ) {
    return tokenCache.token
  }
  const tok = await createInstallationToken(app)
  tokenCache = {
    token: tok.token,
    expiresAtMs: Date.parse(tok.expires_at) || now + 50 * 60_000,
    installationId: app.installation_id,
  }
  return tok.token
}

/**
 * Env for `gh` / git when talking to GitHub.
 * - app: GH_TOKEN = installation token (acts as ReplaceMe[bot])
 * - pat: inherit process env (gh auth / GH_TOKEN)
 */
export async function githubProcessEnv(cfg: Config): Promise<NodeJS.ProcessEnv> {
  if (cfg.github.auth !== "app") {
    return { ...process.env }
  }
  const token = await getInstallationAccessToken(cfg)
  return {
    ...process.env,
    GH_TOKEN: token,
    GITHUB_TOKEN: token,
    // avoid gh trying interactive browser auth
    GH_PROMPT_DISABLED: "1",
  }
}

export function isAppAuth(cfg: Config): boolean {
  return cfg.github.auth === "app"
}
