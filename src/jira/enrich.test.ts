import { describe, expect, it, vi } from "vitest"
import type { Ticket } from "../domain/types.js"
import type { JiraClient } from "./client.js"
import { enrichIssueAfterPlan } from "./enrich.js"

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  key: "SEM-9",
  summary: "Landing sayfası",
  description: "Hero ve CTA olacak, marka renkleri kullanılacak ve mobil uyumlu olsun lütfen.",
  status: "To Do",
  url: "https://x/browse/SEM-9",
  order: 0,
  issueType: "Task",
  ...over,
})

describe("enrichIssueAfterPlan", () => {
  it("uses rich subtasks with descriptions", async () => {
    const updateIssue = vi.fn(async () => {})
    const createSubtask = vi.fn(
      async (_p: string, summary: string, _opts?: { description?: string }) => `SEM-${summary.length}`,
    )
    const client = {
      updateIssue,
      createSubtask,
    } as unknown as JiraClient

    const plan = `# SEM-9
## Steps
- [ ] index.html
- [ ] hero

\`\`\`replaceme-board
{"labels":["replaceme","ui","landing"],"due_in_days":4,"rewrite_description":true,"description_md":"## Bağlam\\n\\nLanding lazım.\\n\\n## Kabul\\n- mobil","subtasks":[{"summary":"HTML iskelet","description":"Semantic HTML ekle, erişilebilir başlıklar"},{"summary":"Hero+CTA","description":"Marka renkleri ve birincil buton"}]}
\`\`\`
`
    const r = await enrichIssueAfterPlan(client, ticket({ description: "kısa" }), plan)
    expect(r.labelsAdded).toEqual(expect.arrayContaining(["replaceme", "ui", "landing"]))
    expect(r.dueDateSet).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(r.descriptionUpdated).toBe(true)
    expect(r.subtasksCreated.length).toBe(2)
    expect(createSubtask).toHaveBeenCalledWith(
      "SEM-9",
      "HTML iskelet",
      expect.objectContaining({ description: expect.stringContaining("Semantic") }),
    )
  })

  it("honours empty subtasks array (no auto-spawn)", async () => {
    const createSubtask = vi.fn()
    const client = {
      updateIssue: vi.fn(async () => {}),
      createSubtask,
    } as unknown as JiraClient
    const plan = `- [ ] a\n- [ ] b\n\n\`\`\`replaceme-board\n{"labels":["replaceme"],"subtasks":[]}\n\`\`\`\n`
    await enrichIssueAfterPlan(client, ticket(), plan)
    expect(createSubtask).not.toHaveBeenCalled()
  })

  it("writes AI description_md when card is sparse", async () => {
    const updateIssue = vi.fn(async () => {})
    const client = {
      updateIssue,
      createSubtask: vi.fn(),
    } as unknown as JiraClient
    const plan = `- [ ] only\n\n\`\`\`replaceme-board
{"labels":["replaceme"],"subtasks":[],"rewrite_description":true,"description_md":"Bu iş için marka renkleriyle modern bir landing hazırlanacak.\\n\\n- Hero\\n- CTA"}
\`\`\`
`
    const r = await enrichIssueAfterPlan(client, ticket({ description: "" }), plan)
    expect(r.descriptionUpdated).toBe(true)
    expect(updateIssue).toHaveBeenCalled()
    const call = updateIssue.mock.calls[0] as unknown as [string, { description?: { type: string } }]
    expect(call[1].description?.type).toBe("doc")
  })
})
