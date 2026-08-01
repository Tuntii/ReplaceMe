import { describe, expect, it, vi } from "vitest"
import type { Config } from "../config/load.js"
import { newRun, type Run, type Ticket } from "../domain/types.js"
import { transition } from "../fsm/machine.js"
import { orchestrate, type RunDeps } from "./orchestrate.js"

const cfg: Config = {
  site: "https://x.atlassian.net",
  email: "me@x.com",
  project: "AB",
  repo: "/repo",
  base_branch: "main",
  opencode_bin: "opencode",
  status: { in_review: "In Review" },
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
    hasNewCommits: vi.fn(() => true),
    push: vi.fn(),
    prView: vi.fn(() => undefined),
    prCreate: vi.fn(() => "https://github.com/x/y/pull/1"),
    jiraComment: vi.fn(async () => {}),
    jiraTransition: vi.fn(async () => {}),
    save: vi.fn(),
    log: vi.fn(),
    ...overrides,
  }
}

describe("orchestrate", () => {
  it("happy path: approved → jira_updated with PR url", async () => {
    const deps = fakeDeps()
    const done = await orchestrate(approvedRun(), cfg, deps)
    expect(done.state).toBe("jira_updated")
    expect(done.prUrl).toBe("https://github.com/x/y/pull/1")
    expect(deps.jiraComment).toHaveBeenCalledWith("AB-1", "PR: https://github.com/x/y/pull/1")
    expect(deps.jiraTransition).toHaveBeenCalledWith("AB-1", "In Review")
  })

  it("worker crash → failed, then resume completes", async () => {
    const deps = fakeDeps({ runWorker: vi.fn(async () => { throw new Error("crash") }) })
    const failed = await orchestrate(approvedRun(), cfg, deps)
    expect(failed.state).toBe("failed")
    expect(failed.failedFrom).toBe("running_worker")
    expect(failed.error).toContain("crash")

    const done = await orchestrate(failed, cfg, fakeDeps())
    expect(done.state).toBe("jira_updated")
  })

  it("no commits → failed before push", async () => {
    const deps = fakeDeps({ hasNewCommits: vi.fn(() => false) })
    const failed = await orchestrate(approvedRun(), cfg, deps)
    expect(failed.state).toBe("failed")
    expect(failed.error).toContain("no commits")
    expect(deps.push).not.toHaveBeenCalled()
  })

  it("jira partial failure stays pr_open; resume reuses existing PR", async () => {
    const deps = fakeDeps({ jiraTransition: vi.fn(async () => { throw new Error("transition denied") }) })
    const partial = await orchestrate(approvedRun(), cfg, deps)
    expect(partial.state).toBe("pr_open")
    expect(partial.prUrl).toBeDefined()
    expect(partial.error).toContain("jira update failed")

    const resumeDeps = fakeDeps({ prView: vi.fn(() => "existing") })
    const done = await orchestrate(partial, cfg, resumeDeps)
    expect(done.state).toBe("jira_updated")
    // resume from pr_open must not re-run worker or push
    expect(resumeDeps.runWorker).not.toHaveBeenCalled()
    expect(resumeDeps.push).not.toHaveBeenCalled()
    expect(resumeDeps.prCreate).not.toHaveBeenCalled()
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
})
