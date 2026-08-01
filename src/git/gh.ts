import { sh } from "./worktree.js"

/** Existing PR URL for the current branch, or undefined. Makes PR creation idempotent. */
export function prView(dir: string): string | undefined {
  try {
    return sh("gh", ["pr", "view", "--json", "url", "--jq", ".url"], dir) || undefined
  } catch {
    return undefined
  }
}

export function prCreate(dir: string, title: string, body: string): string {
  return sh("gh", ["pr", "create", "--title", title, "--body", body], dir)
}
