import fs from "node:fs"
import type { Config } from "../config/load.js"
import type { Run, RunRepo } from "../domain/types.js"
import type { PrChecksResult } from "../git/gh.js"
import { transition } from "../fsm/machine.js"
import { hasProductChanges, plantPlanInWorktrees } from "../plan/in-repo.js"
import { draftPrBody } from "../plan/pr-body.js"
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
  prChecks(dir: string): Promise<PrChecksResult>
  draftReview(run: Run): ReviewDraft
  prReview(dir: string, body: string, event: ReviewDraft["event"]): void | Promise<void>
  jiraComment(key: string, text: string): Promise<void>
  jiraTransition(key: string, statusName: string): Promise<void>
  save(run: Run): void
  log(msg: string): void
}

function worktreeDirs(run: Run, cfg: Config, deps: RunDeps): string[] {
  if (run.repos?.length) {
    return run.repos
      .map((r) => r.worktree)
      .filter((d): d is string => Boolean(d))
  }
  if (run.worktree) return [run.worktree]
  // legacy path for unit tests that only mock ensureWorktree
  const dir = deps.ensureWorktree(cfg.repo, run.key, cfg.base_branch)
  return [dir]
}

/**
 * Drive a run from its current state through test → PR → review → jira_updated.
 * Supports multi-repo: commits/PRs per worktree under run.repos.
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
        // Prefer pre-built bundle/worktrees from prepareRunRepos; else legacy single
        let dirs = worktreeDirs(run, cfg, deps)
        if (!run.worktree) {
          const dir = dirs[0]!
          run = {
            ...run,
            worktree: dir,
            branch: `replaceme/${run.key}`,
            repos: run.repos ?? [{ github_repo: "", clonePath: cfg.repo, worktree: dir }],
          }
          deps.save(run)
        }
        dirs = worktreeDirs(run, cfg, deps)
        if (run.planPath && fs.existsSync(run.planPath)) {
          plantPlanInWorktrees(dirs, run.key, fs.readFileSync(run.planPath, "utf8"), deps.log)
        }
        try {
          await deps.runWorker(run.worktree!, run)
        } catch (e) {
          return step(run, "fail", String(e instanceof Error ? e.message : e))
        }
        dirs = worktreeDirs(run, cfg, deps)
        const anyCommits = dirs.some((d) => deps.hasNewCommits(d, cfg.base_branch))
        if (!anyCommits) {
          return step(run, "fail", "worker produced no commits in any repo")
        }
        const anyProduct = dirs.some((d) =>
          fs.existsSync(d) ? hasProductChanges(d, cfg.base_branch) : true,
        )
        if (!anyProduct) {
          return step(run, "fail", "worker produced no product changes (only the in-repo plan file)")
        }
        run = step(run, "worker_ok")
        break
      }

      case "testing": {
        const dirs = worktreeDirs(run, cfg, deps)
        if (!cfg.run_tests) {
          run = { ...run, testSummary: "SKIP: run_tests=false in config" }
          deps.save(run)
          run = step(run, "tests_ok")
          break
        }
        try {
          const summaries: string[] = []
          for (const dir of dirs) {
            // only test repos that have commits
            if (!deps.hasNewCommits(dir, cfg.base_branch)) continue
            const result = deps.runTests(dir, run)
            summaries.push(result.summary)
            if (!result.ok) {
              return step(run, "fail", `tests failed: ${result.summary.slice(0, 500)}`)
            }
          }
          run = {
            ...run,
            testSummary: summaries.join("\n---\n") || "no repos with commits to test",
          }
          deps.save(run)
          run = step(run, "tests_ok")
        } catch (e) {
          return step(run, "fail", String(e instanceof Error ? e.message : e))
        }
        break
      }

      case "pushing": {
        try {
          const prUrls: string[] = []
          const nextRepos: RunRepo[] = []

          const entries =
            run.repos?.length && run.repos.some((r) => r.worktree)
              ? run.repos
              : [
                  {
                    github_repo: "",
                    clonePath: cfg.repo,
                    worktree: run.worktree!,
                  } satisfies RunRepo,
                ]

          for (const entry of entries) {
            const dir = entry.worktree
            if (!dir || !deps.hasNewCommits(dir, cfg.base_branch)) {
              nextRepos.push(entry)
              continue
            }
            if (run.planPath && fs.existsSync(run.planPath)) {
              plantPlanInWorktrees([dir], run.key, fs.readFileSync(run.planPath, "utf8"), deps.log)
            }
            await deps.push(dir)
            const existing = await deps.prView(dir)
            const label = entry.github_repo ? ` (${entry.github_repo})` : ""
            const url =
              existing ??
              (await deps.prCreate(
                dir,
                `${run.key}: ${run.ticket.summary}${label}`,
                draftPrBody(run, { githubRepo: entry.github_repo || undefined }),
              ))
            prUrls.push(url)
            nextRepos.push({ ...entry, prUrl: url })
          }

          if (prUrls.length === 0) {
            return step(run, "fail", "nothing to push — no commits in any repo worktree")
          }

          run = {
            ...run,
            repos: nextRepos,
            prUrl: prUrls[0],
            prUrls,
          }
          // A PR exists, so the card belongs in review now — not after the bot
          // finishes writing its review. Best effort: a board without that
          // transition must not stall the run.
          try {
            await deps.jiraTransition(run.key, cfg.status.in_review)
          } catch (e) {
            deps.log(`jira: could not move ${run.key} to ${cfg.status.in_review}: ${e instanceof Error ? e.message : e}`)
          }
          run = step(run, "pushed")
        } catch (e) {
          return step(run, "fail", String(e instanceof Error ? e.message : e))
        }
        break
      }

      case "pr_open": {
        if (cfg.ci_wait_sec > 0) {
          try {
            const dirs = worktreeDirs(run, cfg, deps).filter((d) =>
              deps.hasNewCommits(d, cfg.base_branch),
            )
            const dir = dirs[0] ?? run.worktree
            if (dir) {
              const start = Date.now()
              let result: PrChecksResult
              for (;;) {
                result = await deps.prChecks(dir)
                const elapsedSec = (Date.now() - start) / 1000
                if (result.pending && elapsedSec < cfg.ci_wait_sec) {
                  await new Promise((r) => setTimeout(r, 15_000))
                  continue
                }
                break
              }

              if (result.pending) {
                deps.log(
                  `${run.key}: CI still pending after ${cfg.ci_wait_sec}s — continuing to review (${result.summary})`,
                )
                run = { ...run, ciSummary: `${result.summary} (timed out waiting for CI)` }
                deps.save(run)
              } else {
                run = { ...run, ciSummary: result.summary }
                deps.save(run)
                if (!result.ok) {
                  try {
                    await deps.jiraTransition(run.key, cfg.status.blocked)
                  } catch (e) {
                    deps.log(
                      `jira: could not move ${run.key} to ${cfg.status.blocked}: ${e instanceof Error ? e.message : e}`,
                    )
                  }
                  return step(run, "fail", `CI failed: ${result.summary}`)
                }
              }
            }
          } catch (e) {
            deps.log(`${run.key}: CI check failed, continuing without it: ${e instanceof Error ? e.message : e}`)
          }
        }

        if (!cfg.auto_review) {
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
        try {
          const draft = deps.draftReview(run)
          const dirs = worktreeDirs(run, cfg, deps).filter((d) =>
            deps.hasNewCommits(d, cfg.base_branch),
          )
          const targets = dirs.length ? dirs : run.worktree ? [run.worktree] : []
          for (const dir of targets) {
            await deps.prReview(dir, draft.body, draft.event)
          }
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
          const urls = run.prUrls?.length ? run.prUrls : run.prUrl ? [run.prUrl] : []
          await deps.jiraComment(
            run.key,
            `[replaceme] PR + review ready\n${urls.join("\n")}\n\n${name} posted a human-style PR review. **Merge stays human.**`,
          )
          run = step(run, "jira_update")
        } catch (e) {
          run = {
            ...run,
            error: `PR/review done at ${run.prUrl}; jira update failed: ${String(e instanceof Error ? e.message : e)} — reply \`rpm resume\``,
          }
          deps.save(run)
          return run
        }
        break
      }

      case "jira_updated":
        deps.log(`done: ${run.key} → ${(run.prUrls ?? [run.prUrl]).filter(Boolean).join(" ")}`)
        return run

      default:
        throw new Error(`${run.key}: cannot run from state '${run.state}'`)
    }
  }
}
