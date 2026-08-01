import { describe, expect, it } from "vitest"
import { nextRun } from "./policy.js"
import type { Run, RunState, Ticket } from "./types.js"

const run = (key: string, state: RunState, order: number): Run => ({
  key,
  state,
  ticket: { key, summary: "s", description: "", status: "", url: "", order } as Ticket,
  history: [],
})

describe("nextRun", () => {
  it("returns undefined on empty", () => {
    expect(nextRun([])).toBeUndefined()
  })

  it("prefers the in-flight run over synced ones", () => {
    const runs = [run("AB-1", "synced", 0), run("AB-2", "running_worker", 5)]
    expect(nextRun(runs)?.key).toBe("AB-2")
  })

  it("otherwise picks lowest order synced, skipping terminal", () => {
    const runs = [run("AB-3", "jira_updated", 0), run("AB-2", "synced", 2), run("AB-1", "synced", 1)]
    expect(nextRun(runs)?.key).toBe("AB-1")
  })
})
