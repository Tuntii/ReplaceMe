import path from "node:path"
import type { Config } from "../config/load.js"
import type { Run, RunRepo, Ticket } from "../domain/types.js"
import type { JiraClient } from "../jira/client.js"
import { getInstallationAccessToken } from "../github/runtime.js"
import { branchName, ensureWorktree } from "./worktree.js"
import { resolveTicketRepos } from "./discover.js"
import {
  ensureManyWorkspaces,
  linkIntoBundle,
  managedRepoPath,
} from "./workspace.js"

export type PrepareLog = (msg: string) => void

async function installationToken(cfg: Config): Promise<string | undefined> {
  if (cfg.github.auth === "app" && cfg.github.installation_id) {
    try {
      return await getInstallationAccessToken(cfg)
    } catch {
      return undefined
    }
  }
  return undefined
}

/** Discover allowlisted repos for a ticket (Jira text + remote links + config). */
export async function discoverReposForTicket(
  cfg: Config,
  client: JiraClient,
  ticket: Ticket,
  log?: PrepareLog,
): Promise<{ repos: string[]; dropped: string[]; fallback: string }> {
  let linkUrls: string[] = []
  try {
    const links = await client.listRemoteLinks(ticket.key)
    linkUrls = links.map((l) => l.url)
  } catch {
    /* optional */
  }
  const { repos, sources } = resolveTicketRepos(ticket, cfg, linkUrls)
  log?.(
    `${ticket.key}: repos → ${repos.join(", ") || "(none)"} ` +
      `[${sources.fallback}` +
      (sources.discoveredDropped.length
        ? `; dropped outside allowlist: ${sources.discoveredDropped.join(", ")}`
        : "") +
      `]`,
  )
  return {
    repos,
    dropped: sources.discoveredDropped,
    fallback: sources.fallback,
  }
}

/**
 * Ensure clones + per-ticket worktrees + multi-repo bundle for OpenCode.
 * Single entry point for bot handlers and CLI.
 */
export async function prepareRunRepos(
  cfg: Config,
  run: Run,
  githubRepos: string[],
  opts?: { log?: PrepareLog },
): Promise<Run> {
  const token = await installationToken(cfg)
  const base = cfg.base_branch
  const log = opts?.log ?? (() => {})

  if (githubRepos.length === 0) {
    if (!cfg.repo?.trim()) {
      throw new Error(
        "no GitHub repos resolved — set github_repo / github_repos in config (company allowlist)",
      )
    }
    const clonePath = path.resolve(cfg.repo)
    const wt = ensureWorktree(clonePath, run.key, base)
    log(`${run.key}: legacy workspace ${wt}`)
    return {
      ...run,
      repos: [{ github_repo: "", clonePath, worktree: wt }],
      worktree: wt,
      branch: branchName(run.key),
      ticket: { ...run.ticket, repos: [] },
    }
  }

  const clones = ensureManyWorkspaces(githubRepos, { token, base_branch: base })
  const runRepos: RunRepo[] = clones.map((c) => {
    const wt = ensureWorktree(c.path, run.key, base)
    return { github_repo: c.github_repo, clonePath: c.path, worktree: wt }
  })

  const openCodeDir =
    runRepos.length === 1
      ? runRepos[0]!.worktree!
      : linkIntoBundle(
          run.key,
          runRepos.map((r) => ({
            github_repo: r.github_repo,
            targetPath: r.worktree!,
          })),
        )

  log(
    `${run.key}: workspace ${runRepos.length} repo(s) → ${openCodeDir} ` +
      `(${runRepos.map((r) => r.github_repo).join(", ")})`,
  )

  return {
    ...run,
    repos: runRepos,
    worktree: openCodeDir,
    branch: branchName(run.key),
    ticket: { ...run.ticket, repos: githubRepos },
  }
}

/** Plan step: clones only (no worktrees yet). Returns ticket with repos set. */
export async function preparePlanRepos(
  cfg: Config,
  client: JiraClient,
  ticket: Ticket,
  opts?: { log?: PrepareLog },
): Promise<{ ticket: Ticket; repos: string[]; dropped: string[] }> {
  const { repos, dropped } = await discoverReposForTicket(cfg, client, ticket, opts?.log)
  if (repos.length === 0 && !cfg.repo?.trim()) {
    throw new Error(
      "no GitHub repos resolved — set github_repo / github_repos in config, or link an allowlisted repo on the issue",
    )
  }
  if (repos.length > 0) {
    const token = await installationToken(cfg)
    ensureManyWorkspaces(repos, { token, base_branch: cfg.base_branch })
  }
  return {
    ticket: { ...ticket, repos },
    repos,
    dropped,
  }
}

export function managedPathsFor(repos: string[]): RunRepo[] {
  return repos.map((g) => ({ github_repo: g, clonePath: managedRepoPath(g) }))
}
