import type { Config } from "../config/load.js"
import { prChecks, prCreate, prReview, prView, type PrChecksResult } from "../git/gh.js"
import { push as gitPush } from "../git/worktree.js"
import type { ReviewDraft } from "../review/draft.js"
import { getInstallationAccessToken, githubProcessEnv, isAppAuth } from "./runtime.js"

/** VCS side-effects bound to config (App installation token or ambient gh/PAT). */
export interface GithubVcs {
  push(dir: string): Promise<void>
  prView(dir: string): Promise<string | undefined>
  prCreate(dir: string, title: string, body: string): Promise<string>
  prReview(dir: string, body: string, event: ReviewDraft["event"]): Promise<void>
  prChecks(dir: string): Promise<PrChecksResult>
}

export function createGithubVcs(cfg: Config): GithubVcs {
  return {
    async push(dir) {
      if (isAppAuth(cfg)) {
        const token = await getInstallationAccessToken(cfg)
        gitPush(dir, { token })
        return
      }
      gitPush(dir)
    },
    async prView(dir) {
      const env = await githubProcessEnv(cfg)
      return prView(dir, env)
    },
    async prCreate(dir, title, body) {
      const env = await githubProcessEnv(cfg)
      return prCreate(dir, title, body, env)
    },
    async prReview(dir, body, event) {
      const env = await githubProcessEnv(cfg)
      prReview(dir, body, event, env)
    },
    async prChecks(dir) {
      const env = await githubProcessEnv(cfg)
      return prChecks(dir, env)
    },
  }
}
