import type { Config } from "../config/load.js"
import type { Run } from "../domain/types.js"
import { transition } from "../fsm/machine.js"

/** Side-effecting steps, injectable for tests. */
export interface RunDeps {
  ensureWorktree(repo: string, key: string, base: string): string
  runWorker(dir: string, run: Run): Promise<void>
  hasNewCommits(dir: string, base: string): boolean
  push(dir: string): void
  prView(dir: string): string | undefined
  prCreate(dir: string, title: string, body: string): string
  jiraComment(key: string, text: string): Promise<void>
  jiraTransition(key: string, statusName: string): Promise<void>
  save(run: Run): void
  log(msg: string): void
}

/**
 * Drive a run from its current state to jira_updated (or failed).
 * Handles both `run` (from approved) and `resume` (from failed / pr_open):
 * the loop dispatches purely on state, so resuming is just re-entering.
 */
export async function orchestrate(run: Run, cfg: Config, deps: RunDeps): Promise<Run> {
  const step = (r: Run, event: Parameters<typeof transition>[1], error?: string): Run => {
    const next = transition(r, event, error)
    deps.save(next)
    return next
  }

  if (run.state === "failed") run = step(run, "resume")
  if (run.state === "approved") run = step(run, "run")

  while (true) {
    switch (run.state) {
      case "running_worker": {
        const dir = deps.ensureWorktree(cfg.repo, run.key, cfg.base_branch)
        run = { ...run, worktree: dir, branch: `replaceme/${run.key}` }
        deps.save(run)
        try {
          await deps.runWorker(dir, run)
        } catch (e) {
          return step(run, "fail", String(e instanceof Error ? e.message : e))
        }
        if (!deps.hasNewCommits(dir, cfg.base_branch)) {
          return step(run, "fail", "worker produced no commits")
        }
        run = step(run, "worker_ok")
        break
      }

      case "pushing": {
        const dir = run.worktree!
        try {
          deps.push(dir)
          const url =
            deps.prView(dir) ??
            deps.prCreate(dir, `${run.key}: ${run.ticket.summary}`, `Closes ${run.ticket.url}\n\nAutomated by replaceme; plan approved by human. Merge stays human.`)
          run = { ...run, prUrl: url }
          run = step(run, "pushed")
        } catch (e) {
          return step(run, "fail", String(e instanceof Error ? e.message : e))
        }
        break
      }

      case "pr_open": {
        // Jira partial failure keeps us in pr_open; resume retries only this step.
        try {
          await deps.jiraComment(run.key, `PR: ${run.prUrl}`)
          await deps.jiraTransition(run.key, cfg.status.in_review)
          run = step(run, "jira_update")
        } catch (e) {
          run = { ...run, error: `PR open at ${run.prUrl}; jira update failed: ${String(e instanceof Error ? e.message : e)} — \`replaceme resume ${run.key}\`` }
          deps.save(run)
          return run
        }
        break
      }

      case "jira_updated":
        deps.log(`done: ${run.key} → ${run.prUrl}`)
        return run

      default:
        throw new Error(`${run.key}: cannot run from state '${run.state}'`)
    }
  }
}
