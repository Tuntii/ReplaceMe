/**
 * Run FSM (keep in sync with docs/eng-plan.md):
 *
 *   synced --plan--> planning --plan_ready--> awaiting_approval
 *   awaiting_approval --approve--> approved   --reject--> cancelled
 *   approved --run--> running_worker --worker_ok--> pushing --pushed--> pr_open
 *   pr_open --jira_update--> jira_updated (terminal)
 *
 *   planning | running_worker | pushing --fail--> failed (records failedFrom)
 *   failed --resume--> failedFrom
 *
 * Jira-partial after PR stays in pr_open (orchestrator retries that step).
 */
import type { Run, RunEvent, RunState } from "../domain/types.js"

const TABLE: Partial<Record<RunState, Partial<Record<RunEvent, RunState>>>> = {
  synced: { plan: "planning" },
  planning: { plan_ready: "awaiting_approval" },
  awaiting_approval: { approve: "approved", reject: "cancelled" },
  // a hopeless failed run must be cancellable, or it blocks WIP=1 forever
  failed: { reject: "cancelled" },
  approved: { run: "running_worker" },
  running_worker: { worker_ok: "pushing" },
  pushing: { pushed: "pr_open" },
  pr_open: { jira_update: "jira_updated" },
}

const CAN_FAIL: RunState[] = ["planning", "running_worker", "pushing"]

export class IllegalTransition extends Error {
  constructor(run: Run, event: RunEvent) {
    super(`${run.key}: cannot '${event}' from state '${run.state}'`)
  }
}

export function transition(run: Run, event: RunEvent, error?: string): Run {
  let to: RunState | undefined
  let failedFrom = run.failedFrom

  if (event === "fail") {
    if (!CAN_FAIL.includes(run.state)) throw new IllegalTransition(run, event)
    to = "failed"
    failedFrom = run.state
  } else if (event === "resume") {
    if (run.state !== "failed" || !run.failedFrom) throw new IllegalTransition(run, event)
    to = run.failedFrom
    failedFrom = undefined
  } else {
    to = TABLE[run.state]?.[event]
    if (!to) throw new IllegalTransition(run, event)
  }

  return {
    ...run,
    state: to,
    failedFrom,
    error: event === "fail" ? error : undefined,
    history: [
      ...run.history,
      { at: new Date().toISOString(), event, from: run.state, to },
    ],
  }
}
