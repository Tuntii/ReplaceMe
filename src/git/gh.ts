import { sh } from "./worktree.js"

export type GhEnv = NodeJS.ProcessEnv

/** Existing PR URL for the current branch, or undefined. Makes PR creation idempotent. */
export function prView(dir: string, env?: GhEnv): string | undefined {
  try {
    return sh("gh", ["pr", "view", "--json", "url", "--jq", ".url"], dir, env) || undefined
  } catch {
    return undefined
  }
}

export function prCreate(dir: string, title: string, body: string, env?: GhEnv): string {
  return sh("gh", ["pr", "create", "--title", title, "--body", body], dir, env)
}

/** Human-style review on the PR for the current branch. */
export function prReview(
  dir: string,
  body: string,
  event: "comment" | "approve" | "request-changes" = "comment",
  env?: GhEnv,
): void {
  const flag =
    event === "approve" ? "--approve" : event === "request-changes" ? "--request-changes" : "--comment"
  sh("gh", ["pr", "review", flag, "--body", body], dir, env)
}
