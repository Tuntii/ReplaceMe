import { describe, expect, it } from "vitest"
import type { Ticket } from "../domain/types.js"
import {
  draftSteps,
  extractPlanCheckboxes,
  extractPlanLead,
  extractStepsFromDescription,
  renderPlan,
} from "./template.js"

const base = (over: Partial<Ticket> = {}): Ticket => ({
  key: "AB-7",
  summary: "Fix the login redirect",
  description: "It is broken",
  status: "To Do",
  url: "https://x/browse/AB-7",
  order: 0,
  ...over,
})

describe("renderPlan", () => {
  it("includes key, summary, description, and ticket-specific steps", () => {
    const md = renderPlan(base())
    expect(md).toContain("# AB-7 — Fix the login redirect")
    expect(md).toContain("It is broken")
    expect(md).toContain("replaceme/AB-7")
    expect(md).toContain("Fix the login redirect")
    expect(md).not.toContain("step 1")
  })

  it("omits empty description block", () => {
    const md = renderPlan(base({ description: "", summary: "s" }))
    expect(md).not.toContain("## Context")
    expect(md).toContain("Implement: s")
  })
})

describe("extractStepsFromDescription", () => {
  it("pulls bullet lines", () => {
    expect(extractStepsFromDescription("- add auth\n- wire tests\n\nnotes")).toEqual([
      "add auth",
      "wire tests",
    ])
  })
})

describe("draftSteps", () => {
  it("uses description bullets when present", () => {
    expect(draftSteps(base({ description: "1. do A\n2. do B" }))).toEqual(["do A", "do B"])
  })

  it("falls back to summary-based steps", () => {
    const steps = draftSteps(base({ description: "" }))
    expect(steps[0]).toContain("Fix the login redirect")
  })
})

describe("extractPlanCheckboxes / lead", () => {
  it("reads checkboxes and lead prose", () => {
    const md = `# SEM-1 — x

We'll add a landing page with a clear CTA.

## Steps
- [ ] add index.html
- [ ] wire CTA
`
    expect(extractPlanCheckboxes(md)).toEqual(["add index.html", "wire CTA"])
    expect(extractPlanLead(md)).toMatch(/landing page/i)
  })
})
