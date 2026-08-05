import { describe, expect, it } from "vitest"
import type { Ticket } from "../domain/types.js"
import { bodyToText } from "../jira/adf.js"
import { formatPlanAdf, formatStatusAdf } from "./format.js"
import { isBotMessage, parseCommand } from "./protocol.js"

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
  it("shows plan from ticket steps when no file", () => {
    const doc = formatPlanAdf(ticket)
    expect(doc.type).toBe("doc")
    const flat = bodyToText(doc)
    expect(isBotMessage(flat)).toBe(true)
    expect(parseCommand(flat)).toBeUndefined()
    expect(flat).toContain("rpm approve")
    expect(flat).toContain("fix login")
    expect(flat).toContain("fix cookie")
    expect(flat).toContain("add test")
    expect(flat).not.toMatch(/step 1/i)
  })

  it("prefers AI plan sections, steps, acceptance (any language)", () => {
    const plan = `# AB-1 — fix login

## Problem / context

Oturum çerezini düzeltiyoruz; redirect /home olmalı. Kullanıcılar login sonrası kayboluyor.

## Approach

Cookie path ve SameSite ayarlarını düzelt; mevcut auth middleware'e dokunma.

## Adımlar
- [ ] cookie path düzelt
- [ ] redirect test ekle

## Tamamlanınca
- [ ] login sonrası /home

## Out of scope
- SSO değişikliği

## Risks & open questions
- Eski mobil client kırılabilir mi?

\`\`\`replaceme-board
{"labels":["replaceme","auth"],"due_in_days":3,"subtasks":[],"acceptance":["login → /home"],"out_of_scope":["SSO"],"risks":["mobil"]}
\`\`\`
`
    const flat = bodyToText(formatPlanAdf(ticket, plan))
    expect(flat).toContain("cookie path düzelt")
    expect(flat).toContain("redirect test ekle")
    expect(flat).toMatch(/çerezini|Oturum/)
    expect(flat).toMatch(/Approach|Cookie path/)
    expect(flat).toContain("login → /home")
    expect(flat).toContain("SSO")
    expect(flat).toContain("rpm approve")
  })

  it("infers from summary when description empty", () => {
    const flat = bodyToText(
      formatPlanAdf({ ...ticket, description: "", summary: "Add logout button" }),
    )
    expect(flat).toContain("Add logout button")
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
