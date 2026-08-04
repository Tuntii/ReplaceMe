import type { Config } from "../config/load.js"
import type { Run } from "../domain/types.js"
import { transition } from "../fsm/machine.js"
import type { TestResult } from "../worker/test-runner.js"
import type { ReviewDraft } from "../review/draft.js"

/** Side-effecting steps, injectable for tests. */
export interface RunDeps {
  ensureWorktree(repo: string, key: string, base: string): string
  runWorker(dir: string, run: Run): Promise<void>
  runTests(dir: string, run: Run): TestResult
  hasNewCommits(dir: string, base: string): boolean
  push(dir: string): void | Promise<void>
  prView(dir: string): string | undefined | Promise<string | undefined>
  prCreate(dir: string, title: string, body: string): string | Promise<string>
  draftReview(run: Run): ReviewDraft
  prReview(dir: string, body: string, event: ReviewDraft["event"]): void | Promise<void>
  jiraComment(key: string, text: string): Promise<void>
  jiraTransition(key: string, statusName: string): Promise<void>
  save(run: Run): void
  log(msg: string): void
}

/**
 * Drive a run from its current state through test → PR → review → jira_updated.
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

      case "testing": {
        const dir = run.worktree!
        if (!cfg.run_tests) {
          run = { ...run, testSummary: "SKIP: run_tests=false in config" }
          deps.save(run)
          run = step(run, "tests_ok")
          break
        }
        try {
          const result = deps.runTests(dir, run)
          run = { ...run, testSummary: result.summary }
          deps.save(run)
          if (!result.ok) {
            return step(run, "fail", `tests failed: ${result.summary.slice(0, 500)}`)
          }
          run = step(run, "tests_ok")
        } catch (e) {
          return step(run, "fail", String(e instanceof Error ? e.message : e))
        }
        break
      }

      case "pushing": {
        const dir = run.worktree!
        try {
          await deps.push(dir)
          const name = cfg.identity.display_name
          const existing = await deps.prView(dir)
          const url =
            existing ??
            (await deps.prCreate(
              dir,
              `${run.key}: ${run.ticket.summary}`,
              [
                `Closes ${run.ticket.url}`,
                ``,
                `## ${name}`,
                `Automated task lifecycle: plan (human-approved) → implement → test → review.`,
                cfg.github.auth === "app"
                  ? `Auth: official GitHub App (\`replacemebott[bot]\`).`
                  : `Auth: gh/PAT (dev fallback).`,
                `**Merge stays human.**`,
                ``,
                run.testSummary ? `### Tests\n${run.testSummary}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
            ))
          run = { ...run, prUrl: url }
          run = step(run, "pushed")
        } catch (e) {
          return step(run, "fail", String(e instanceof Error ? e.message : e))
        }
        break
      }

      case "pr_open": {
        if (!cfg.auto_review) {
          // skip review state machine: jump via synthetic path
          run = step(run, "review")
          run = { ...run, reviewBody: "(auto_review=false)" }
          deps.save(run)
          run = step(run, "review_ok")
          break
        }
        run = step(run, "review")
        break
      }

      case "reviewing": {
        const dir = run.worktree!
        try {
          const draft = deps.draftReview(run)
          await deps.prReview(dir, draft.body, draft.event)
          run = { ...run, reviewBody: draft.body }
          deps.save(run)
          run = step(run, "review_ok")
        } catch (e) {
          return step(run, "fail", `review failed: ${e instanceof Error ? e.message : e}`)
        }
        break
      }

      case "reviewed": {
        try {
          const name = cfg.identity.display_name
          await deps.jiraComment(
            run.key,
            `[replaceme] PR + review ready\n${run.prUrl}\n\n${name} posted a human-style PR review. **Merge stays human.**`,
          )
          await deps.jiraTransition(run.key, cfg.status.in_review)
          run = step(run, "jira_update")
        } catch (e) {
          run = {
            ...run,
            error: `PR/review done at ${run.prUrl}; jira update failed: ${String(e instanceof Error ? e.message : e)} — reply \`rm resume\``,
          }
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
