export type RunState =
  | "synced"
  | "planning"
  | "awaiting_approval"
  | "approved"
  | "running_worker"
  | "testing"
  | "pushing"
  | "pr_open"
  | "reviewing"
  | "reviewed"
  | "jira_updated"
  | "failed"
  | "cancelled"

export type RunEvent =
  | "plan"
  | "plan_ready"
  | "approve"
  | "reject"
  | "run"
  | "worker_ok"
  | "tests_ok"
  | "pushed"
  | "review"
  | "review_ok"
  | "jira_update"
  | "fail"
  | "resume"

export const TERMINAL_STATES: RunState[] = ["jira_updated", "cancelled"]

export interface Ticket {
  key: string
  summary: string
  description: string
  status: string
  url: string
  /** position in the sync result — Jira rank order */
  order: number
  issueType?: string
  priority?: string
  /** numeric Jira issue id (for dev-status etc.) */
  id?: string
  /** Jira labels */
  labels?: string[]
  /** Component names */
  components?: string[]
  /** Due date YYYY-MM-DD */
  dueDate?: string
  /** Parent issue key when this is a sub-task */
  parentKey?: string
  /**
   * GitHub repos for this ticket (`owner/name`), discovered + configured.
   * A company ticket may span multiple repos.
   */
  repos?: string[]
}

/** One git repository touched by a run. */
export interface RunRepo {
  /** owner/name */
  github_repo: string
  /** managed clone ~/.replaceme/repos/... */
  clonePath: string
  /** per-ticket worktree path */
  worktree?: string
  prUrl?: string
}

export interface HistoryEntry {
  at: string
  event: RunEvent
  from: RunState
  to: RunState
}

export interface Run {
  key: string
  state: RunState
  ticket: Ticket
  planPath?: string
  branch?: string
  /**
   * OpenCode working directory: multi-repo bundle path when multiple repos,
   * otherwise the single worktree.
   */
  worktree?: string
  /** All repos involved (1..N). Empty/undefined = legacy single cfg.repo. */
  repos?: RunRepo[]
  prUrl?: string
  /** All PR URLs when multi-repo */
  prUrls?: string[]
  /** last test command output summary */
  testSummary?: string
  /** last CI checks summary from `gh pr checks` */
  ciSummary?: string
  /** last PR review body (markdown) */
  reviewBody?: string
  error?: string
  /** state to return to on `resume` after a failure */
  failedFrom?: RunState
  history: HistoryEntry[]
}

export function newRun(ticket: Ticket): Run {
  return { key: ticket.key, state: "synced", ticket, history: [] }
}
