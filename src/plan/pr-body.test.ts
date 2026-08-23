import { describe, expect, it } from "vitest"
import { newRun, type Ticket } from "../domain/types.js"
import { draftPrBody } from "./pr-body.js"

const ticket: Ticket = {
  key: "SEM-9",
  summary: "Landing sayfası",
  description: "hero",
  status: "To Do",
  url: "https://x.atlassian.net/browse/SEM-9",
  order: 0,
}

describe("draftPrBody", () => {
  it("builds a spec excerpt with ticket key, goal, steps, acceptance", () => {
    const run = { ...newRun(ticket), planPath: undefined }
    const plan = `# SEM-9 — landing

## Goal

Marka renkleriyle landing.

## Approach

Tek HTML dosyası, CSS ayrı değil.

## Steps
- [ ] index.html
- [ ] CTA

## Done when
- [ ] mobil ok

## Out of scope
- SEO

\`\`\`replaceme-board
{"labels":["replaceme"],"acceptance":["mobil"],"out_of_scope":["SEO"]}
\`\`\`
`
    const body = draftPrBody(run, { planMarkdown: plan, githubRepo: "SemantiCAD/web" })
    expect(body).toContain("SEM-9")
    expect(body).toContain("https://x.atlassian.net/browse/SEM-9")
    expect(body).toContain("Marka renkleriyle")
    expect(body).toContain("index.html")
    expect(body).toContain("## Acceptance")
    expect(body).toContain("docs/plans/SEM-9.md")
    expect(body).toContain("Merge stays human")
    expect(body).not.toMatch(/Automated task lifecycle/)
  })
})
