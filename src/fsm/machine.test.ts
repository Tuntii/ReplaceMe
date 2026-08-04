import { describe, expect, it } from "vitest"
import { newRun, type Ticket } from "../domain/types.js"
import { IllegalTransition, transition } from "./machine.js"

const ticket: Ticket = {
  key: "AB-1",
  summary: "s",
  description: "",
  status: "To Do",
  url: "https://x.atlassian.net/browse/AB-1",
  order: 0,
}

describe("fsm", () => {
  it("walks the happy path (implement → test → PR → review → jira)", () => {
    let r = newRun(ticket)
    for (const e of [
      "plan",
      "plan_ready",
      "approve",
      "run",
      "worker_ok",
      "tests_ok",
      "pushed",
      "review",
      "review_ok",
      "jira_update",
    ] as const) {
      r = transition(r, e)
    }
    expect(r.state).toBe("jira_updated")
    expect(r.history).toHaveLength(10)
  })

  it("rejects illegal transitions", () => {
    const r = newRun(ticket)
    expect(() => transition(r, "approve")).toThrow(IllegalTransition)
    expect(() => transition(r, "run")).toThrow(IllegalTransition)
    expect(() => transition(r, "resume")).toThrow(IllegalTransition)
  })

  it("reject cancels from awaiting_approval", () => {
    let r = newRun(ticket)
    r = transition(r, "plan")
    r = transition(r, "plan_ready")
    r = transition(r, "reject")
    expect(r.state).toBe("cancelled")
  })

  it("reject cancels from synced and approved (bot stop)", () => {
    expect(transition(newRun(ticket), "reject").state).toBe("cancelled")
    let r = newRun(ticket)
    for (const e of ["plan", "plan_ready", "approve"] as const) r = transition(r, e)
    expect(transition(r, "reject").state).toBe("cancelled")
  })

  it("fail records origin, resume returns to it", () => {
    let r = newRun(ticket)
    for (const e of ["plan", "plan_ready", "approve", "run"] as const) r = transition(r, e)
    r = transition(r, "fail", "boom")
    expect(r.state).toBe("failed")
    expect(r.failedFrom).toBe("running_worker")
    expect(r.error).toBe("boom")
    r = transition(r, "resume")
    expect(r.state).toBe("running_worker")
    expect(r.failedFrom).toBeUndefined()
    expect(r.error).toBeUndefined()
  })

  it("a failed run can be cancelled (unblocks WIP)", () => {
    let r = newRun(ticket)
    for (const e of ["plan", "plan_ready", "approve", "run"] as const) r = transition(r, e)
    r = transition(r, "fail", "hopeless")
    r = transition(r, "reject")
    expect(r.state).toBe("cancelled")
  })

  it("cannot fail from synced or terminal states", () => {
    const r = newRun(ticket)
    expect(() => transition(r, "fail")).toThrow(IllegalTransition)
  })
})
