import { describe, expect, it } from "vitest"
import { newRun, type Ticket } from "../domain/types.js"
import { draftPrReview } from "./draft.js"

const ticket: Ticket = {
  key: "AB-1",
  summary: "Landing",
  description: "html",
  status: "In Progress",
  url: "https://x/browse/AB-1",
  order: 0,
}

describe("draftPrReview", () => {
  it("writes a human-style review and uses comment event", () => {
    const run = {
      ...newRun(ticket),
      prUrl: "https://github.com/x/y/pull/1",
      branch: "replaceme/AB-1",
      testSummary: "PASS fake",
    }
    const d = draftPrReview(run)
    expect(d.event).toBe("comment")
    expect(d.body).toContain("ready for human merge")
    expect(d.body).toContain("PASS fake")
    expect(d.body).toContain("AB-1")
  })
})
