import { describe, expect, it, vi } from "vitest"
import type { Config } from "../config/load.js"
import { newRun, type Run, type Ticket } from "../domain/types.js"
import { transition } from "../fsm/machine.js"
import { orchestrate, type RunDeps } from "./orchestrate.js"

const cfg: Config = {
  site: "https://x.atlassian.net",
  email: "bot@x.com",
  operator_email: "human@x.com",
  project: "AB",
  repo: "/repo",
  github_repos: [],
  base_branch: "main",
  opencode_bin: "opencode",
  poll_interval_sec: 15,
  webhook_port: 0,
  ci_wait_sec: 600,
  plan_ai: false,
  auto_plan_on_assign: true,
  run_tests: true,
  auto_review: true,
  identity: { display_name: "ReplaceMe", mode: "bot" },
  github: { auth: "app", app_id: "1", installation_id: "2", app_slug: "replacemebott" },
  jira: { auth: "token" },
  status: { in_progress: "In Progress", in_review: "In Review", blocked: "Blocked" },
}

const ticket: Ticket = { key: "AB-1", summary: "s", description: "", status: "To Do", url: "https://x/browse/AB-1", order: 0 }

function approvedRun(): Run {
  let r = newRun(ticket)
  for (const e of ["plan", "plan_ready", "approve"] as const) r = transition(r, e)
  return r
}

function fakeDeps(overrides: Partial<RunDeps> = {}): RunDeps {
  return {
    ensureWorktree: vi.fn(() => "/repo/.replaceme-wt/AB-1"),
    runWorker: vi.fn(async () => {}),
    runTests: vi.fn(() => ({ ran: true, ok: true, summary: "PASS fake" })),
    hasNewCommits: vi.fn(() => true),
    push: vi.fn(),
    prView: vi.fn(() => undefined),
    prCreate: vi.fn(() => "https://github.com/x/y/pull/1"),
    prChecks: vi.fn(async () => ({ ok: true, pending: false, checks: [], summary: "all checks passed" })),
    draftReview: vi.fn(() => ({ body: "review body", event: "comment" as const })),
    prReview: vi.fn(),
    jiraComment: vi.fn(async () => {}),
    jiraTransition: vi.fn(async () => {}),
    save: vi.fn(),
    log: vi.fn(),
    ...overrides,
  }
}

describe("orchestrate", () => {
  it("happy path: approved → jira_updated with PR + review", async () => {
    const deps = fakeDeps()
    const done = await orchestrate(approvedRun(), cfg, deps)
    expect(done.state).toBe("jira_updated")
    expect(done.prUrl).toBe("https://github.com/x/y/pull/1")
    expect(done.testSummary).toContain("PASS")
    expect(deps.prReview).toHaveBeenCalled()
    expect(deps.jiraTransition).toHaveBeenCalledWith("AB-1", "In Review")
    expect(deps.prCreate).toHaveBeenCalled()
    const prBody = String((deps.prCreate as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] ?? "")
    expect(prBody).toContain("AB-1")
    expect(prBody).toContain("docs/plans/AB-1.md")
    expect(prBody).not.toMatch(/Automated task lifecycle/)
  })

  it("tests fail → failed before push", async () => {
    const deps = fakeDeps({
      runTests: vi.fn(() => ({ ran: true, ok: false, summary: "FAIL boom" })),
    })
    const failed = await orchestrate(approvedRun(), cfg, deps)
    expect(failed.state).toBe("failed")
    expect(failed.failedFrom).toBe("testing")
    expect(deps.push).not.toHaveBeenCalled()
  })

  it("worker crash → failed, then resume completes", async () => {
    const deps = fakeDeps({ runWorker: vi.fn(async () => { throw new Error("crash") }) })
    const failed = await orchestrate(approvedRun(), cfg, deps)
    expect(failed.state).toBe("failed")
    expect(failed.failedFrom).toBe("running_worker")

    const done = await orchestrate(failed, cfg, fakeDeps())
    expect(done.state).toBe("jira_updated")
  })

  it("no commits → failed before tests/push", async () => {
    const deps = fakeDeps({ hasNewCommits: vi.fn(() => false) })
    const failed = await orchestrate(approvedRun(), cfg, deps)
    expect(failed.state).toBe("failed")
    expect(failed.error).toContain("no commits")
    expect(deps.push).not.toHaveBeenCalled()
  })

  it("a denied In Review transition does not stall the run", async () => {
    const deps = fakeDeps({
      jiraTransition: vi.fn(async () => {
        throw new Error("transition denied")
      }),
    })
    const done = await orchestrate(approvedRun(), cfg, deps)
    expect(done.state).toBe("jira_updated")
    expect(deps.jiraTransition).toHaveBeenCalled()
  })

  it("jira comment failure stays reviewed; resume finishes jira", async () => {
    const deps = fakeDeps({
      jiraComment: vi.fn(async () => {
        throw new Error("comment denied")
      }),
    })
    const partial = await orchestrate(approvedRun(), cfg, deps)
    expect(partial.state).toBe("reviewed")
    expect(partial.prUrl).toBeDefined()
    expect(partial.error).toContain("jira update failed")

    const resumeDeps = fakeDeps({ prView: vi.fn(() => "existing") })
    const done = await orchestrate(partial, cfg, resumeDeps)
    expect(done.state).toBe("jira_updated")
    expect(resumeDeps.runWorker).not.toHaveBeenCalled()
    expect(resumeDeps.push).not.toHaveBeenCalled()
  })

  it("existing PR is reused (idempotent re-run)", async () => {
    const deps = fakeDeps({ prView: vi.fn(() => "https://github.com/x/y/pull/9") })
    const done = await orchestrate(approvedRun(), cfg, deps)
    expect(done.prUrl).toBe("https://github.com/x/y/pull/9")
    expect(deps.prCreate).not.toHaveBeenCalled()
  })

  it("refuses to run from a non-runnable state", async () => {
    await expect(orchestrate(newRun(ticket), cfg, fakeDeps())).rejects.toThrow(/cannot run/)
  })

  it("failing CI checks fail the run and block the ticket", async () => {
    const deps = fakeDeps({
      prChecks: vi.fn(async () => ({
        ok: false,
        pending: false,
        checks: [],
        summary: "2 passed, 1 failed: build",
      })),
    })
    const failed = await orchestrate(approvedRun(), cfg, deps)
    expect(failed.state).toBe("failed")
    expect(failed.error).toContain("CI failed")
    expect(deps.jiraTransition).toHaveBeenCalledWith("AB-1", "Blocked")
  })

  it("ci_wait_sec=0 skips the CI gate entirely", async () => {
    const deps = fakeDeps()
    const done = await orchestrate(approvedRun(), { ...cfg, ci_wait_sec: 0 }, deps)
    expect(done.state).toBe("jira_updated")
    expect(deps.prChecks).not.toHaveBeenCalled()
  })
})
