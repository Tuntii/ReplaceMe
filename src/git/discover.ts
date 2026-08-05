import type { Config } from "../config/load.js"
import type { Ticket } from "../domain/types.js"
import { parseGithubRepo } from "./workspace.js"

/** Unique list of `owner/name` from config (primary + registry). */
export function configRepoList(cfg: Pick<Config, "github_repo" | "github_repos">): string[] {
  const out: string[] = []
  const add = (raw: string | undefined) => {
    if (!raw?.trim()) return
    try {
      out.push(parseGithubRepo(raw).full)
    } catch {
      // ignore invalid entries
    }
  }
  add(cfg.github_repo)
  for (const r of cfg.github_repos ?? []) add(r)
  return [...new Set(out)]
}

/** Primary repo only (github_repo, else first of github_repos). */
export function primaryRepo(cfg: Pick<Config, "github_repo" | "github_repos">): string | undefined {
  if (cfg.github_repo?.trim()) {
    try {
      return parseGithubRepo(cfg.github_repo).full
    } catch {
      /* fall through */
    }
  }
  const list = configRepoList(cfg)
  return list[0]
}

/** Extract github.com owner/name from free text (URLs preferred). */
export function discoverReposFromText(text: string): string[] {
  if (!text?.trim()) return []
  const found: string[] = []
  const urlRe = /github\.com[/:]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/gi
  let m: RegExpExecArray | null
  while ((m = urlRe.exec(text))) {
    found.push(`${m[1]}/${m[2]!.replace(/\.git$/i, "")}`)
  }
  return [...new Set(found)]
}

/**
 * Resolve which repos a ticket should use (company-safe).
 *
 * Rules (re-plan 2026-08-05):
 * - Config allowlist = github_repo + github_repos (required for multi-repo safety).
 * - Discovery (description + remote links + ticket.repos) is **hard-filtered** to allowlist.
 * - Outside allowlist → dropped (never trusted).
 * - Empty discovery → **primary only** (not the full allowlist — avoids touching every repo).
 * - Empty allowlist + discovery → empty (operator must configure github_repos).
 */
export function resolveTicketRepos(
  ticket: Pick<Ticket, "summary" | "description" | "repos">,
  cfg: Pick<Config, "github_repo" | "github_repos">,
  extraTexts: string[] = [],
): {
  repos: string[]
  sources: {
    discovered: string[]
    discoveredAllowed: string[]
    discoveredDropped: string[]
    config: string[]
    fallback: "primary" | "none" | "discovered"
  }
} {
  const config = configRepoList(cfg)
  const allow = new Set(config.map((c) => c.toLowerCase()))
  const blob = [ticket.summary, ticket.description, ...(ticket.repos ?? []), ...extraTexts].join(
    "\n",
  )

  const rawDiscovered = new Set<string>()
  for (const r of discoverReposFromText(blob)) rawDiscovered.add(r)
  if (ticket.repos?.length) {
    for (const r of ticket.repos) {
      try {
        rawDiscovered.add(parseGithubRepo(r).full)
      } catch {
        /* skip */
      }
    }
  }
  const discovered = [...rawDiscovered]

  // Hard allowlist: only keep discovered repos that are in config
  const discoveredAllowed =
    config.length === 0
      ? [] // no allowlist → refuse free discovery (company mode)
      : discovered.filter((d) => allow.has(d.toLowerCase()))
  const discoveredDropped = discovered.filter((d) => !allow.has(d.toLowerCase()))

  let repos: string[]
  let fallback: "primary" | "none" | "discovered"

  if (discoveredAllowed.length > 0) {
    repos = discoveredAllowed
    fallback = "discovered"
  } else {
    const primary = primaryRepo(cfg)
    if (primary) {
      repos = [primary]
      fallback = "primary"
    } else {
      repos = []
      fallback = "none"
    }
  }

  return {
    repos: [...new Set(repos)],
    sources: {
      discovered,
      discoveredAllowed,
      discoveredDropped,
      config,
      fallback,
    },
  }
}
