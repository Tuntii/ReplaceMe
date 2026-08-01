import { describe, expect, it } from "vitest"
import type { Ticket } from "../domain/types.js"
import { renderPlan } from "./template.js"

describe("renderPlan", () => {
  it("includes key, summary, description, and branch constraint", () => {
    const t: Ticket = {
      key: "AB-7",
      summary: "Fix the thing",
      description: "It is broken",
      status: "To Do",
      url: "https://x/browse/AB-7",
      order: 0,
    }
    const md = renderPlan(t)
    expect(md).toContain("# AB-7 — Fix the thing")
    expect(md).toContain("It is broken")
    expect(md).toContain("replaceme/AB-7")
  })

  it("marks empty descriptions", () => {
    const t: Ticket = { key: "AB-8", summary: "s", description: "", status: "", url: "", order: 0 }
    expect(renderPlan(t)).toContain("_no description_")
  })
})
