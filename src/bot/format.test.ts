import { describe, expect, it } from "vitest"
import type { Ticket } from "../domain/types.js"
import { bodyToText } from "../jira/adf.js"
import { formatPlanAdf, formatStatusAdf } from "./format.js"
import { isBotMessage, parseCommand } from "./protocol.js"
// format tests only

const ticket: Ticket = {
  key: "AB-1",
  summary: "fix login",
  description: "Users stuck on redirect.\n\n- fix cookie\n- add test",
  status: "To Do",
  url: "https://x/browse/AB-1",
  order: 0,
  issueType: "Task",
  priority: "Medium",
}

describe("formatPlanAdf", () => {
  it("shows goal, ticket context, and real steps — not dummy step 1", () => {
    const doc = formatPlanAdf(ticket)
    expect(doc.type).toBe("doc")
    const flat = bodyToText(doc)
    expect(isBotMessage(flat)).toBe(true)
    expect(parseCommand(flat)).toBeUndefined()
    expect(flat).toContain("rm approve")
    expect(flat).toContain("fix login")
    expect(flat).toContain("fix cookie")
    expect(flat).toContain("add test")
    expect(flat).not.toMatch(/step 1/i)
    expect(flat).toContain("From the ticket")
  })

  it("infers from summary when description empty", () => {
    const flat = bodyToText(
      formatPlanAdf({ ...ticket, description: "", summary: "Add logout button" }),
    )
    expect(flat).toContain("Add logout button")
    expect(flat).toContain("No description")
  })
})

describe("formatStatusAdf", () => {
  it("includes state", () => {
    const flat = bodyToText(formatStatusAdf("AB-1", "awaiting_approval", { prUrl: "https://x/1" }))
    expect(flat).toContain("awaiting_approval")
    expect(flat).toContain("https://x/1")
    expect(isBotMessage(flat)).toBe(true)
  })
})
