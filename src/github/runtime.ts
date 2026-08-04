import type { Config } from "../config/load.js"
import {
  createInstallationToken,
  resolvePrivateKeyPath,
  type GitHubAppConfig,
} from "./app-auth.js"

let tokenCache: { token: string; expiresAtMs: number; installationId: string } | undefined

export function clearInstallationTokenCache(): void {
  tokenCache = undefined
}

function appCfgFrom(cfg: Config): GitHubAppConfig {
  if (!cfg.github.app_id || !cfg.github.installation_id) {
    throw new Error(
      'github.auth=app requires app_id + installation_id — run `replaceme auth-github`',
    )
  }
  return {
    app_id: cfg.github.app_id,
    installation_id: cfg.github.installation_id,
    private_key_path: resolvePrivateKeyPath({
      app_id: cfg.github.app_id,
      installation_id: cfg.github.installation_id,
      private_key_path: cfg.github.private_key_path,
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
