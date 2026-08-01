export type RunState =
  | "synced"
  | "planning"
  | "awaiting_approval"
  | "approved"
  | "running_worker"
  | "pushing"
  | "pr_open"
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
  | "pushed"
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
  worktree?: string
  prUrl?: string
  error?: string
  /** state to return to on `resume` after a failure */
  failedFrom?: RunState
  history: HistoryEntry[]
}

export function newRun(ticket: Ticket): Run {
  return { key: ticket.key, state: "synced", ticket, history: [] }
}
