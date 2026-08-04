import type { Ticket } from "../domain/types.js"

/** Pull checklist-like lines out of a free-text description. */
export function extractStepsFromDescription(description: string): string[] {
  const lines = description
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const fromBullets = lines
    .map((l) => l.replace(/^[-*•]\s+/, "").replace(/^\d+[.)]\s+/, "").trim())
    .filter((l, i) => {
      const raw = lines[i]!
      return /^[-*•]\s+/.test(raw) || /^\d+[.)]\s+/.test(raw)
    })
    .filter((l) => l.length > 2)

  if (fromBullets.length > 0) return fromBullets

  // Short paragraphs as soft goals (skip tiny noise)
  const paras = description
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 12)
  return paras.slice(0, 5)
}

/** Concrete default steps grounded in the ticket — never a naked "step 1". */
export function draftSteps(ticket: Ticket): string[] {
  const summary = ticket.summary.trim() || ticket.key
  const desc = (ticket.description || "").trim()
  const fromDesc = extractStepsFromDescription(desc)

  // Multiple real checklist items from the ticket body
  if (fromDesc.length > 1) {
    return fromDesc.map((s) => s.replace(/^\[ \]\s*/, ""))
  }

  // Single bullet/paragraph that just restates the ask → expand into an implementable plan
  const oneLiner = (fromDesc[0] || desc || summary).replace(/\s+/g, " ").trim()
  const looksLikeHtmlLanding =
    /landing|html|sayfa|page|hero|web/i.test(`${summary} ${oneLiner}`)

  if (looksLikeHtmlLanding) {
    return [
      `Deliver: ${summary}`,
      "Add a single self-contained HTML landing page (e.g. index.html) with semantic structure",
      "Include hero, short value section, and a primary CTA matching the ticket ask",
      "Style inline or with a small CSS file — no build step unless the repo already has one",
      "Open the page locally and sanity-check layout before finishing",
    ]
  }

  if (fromDesc.length === 1) {
    return [
      `Implement: ${summary}`,
      fromDesc[0]!,
      "Find the right place in the repo and make the smallest change that satisfies the ticket",
      "Add or update tests if the project has a test suite",
      "Verify the change locally before finishing",
    ]
  }

  return [
    `Implement: ${summary}`,
    "Locate the relevant code in the repo and make the smallest change that satisfies the ticket",
    "Add or update tests if the project has a test suite",
    "Run tests / typecheck and fix failures before finishing",
  ]
}

/** Local plan file the worker reads. Content must be ticket-specific. */
export function renderPlan(t: Ticket): string {
  const steps = draftSteps(t)
  const desc = t.description?.trim() || "(no description on the Jira issue)"
  const meta = [
    t.issueType && `Type: ${t.issueType}`,
    t.priority && `Priority: ${t.priority}`,
    `Status: ${t.status}`,
  ]
    .filter(Boolean)
    .join(" · ")

  return `# ${t.key} — ${t.summary}

${meta}
URL: ${t.url}

## Goal

${t.summary}

## Context (from Jira)

${desc}

## Plan

${steps.map((s) => `- [ ] ${s}`).join("\n")}

## Test plan

- [ ] Run the project's tests if a suite exists (or note SKIP with reason)
- [ ] Manually verify the ticket acceptance (browser / CLI / API as relevant)
- [ ] Confirm no secrets or unrelated files in the diff

## Review notes (for the bot PR review)

- Summarize what changed and why
- Call out risks and residual human checks
- Do not merge — human merges

## Constraints

- Branch: replaceme/${t.key}
- Commit only; never push or merge
- Stay inside the worktree; smallest change that closes the ticket
- Identity: bot teammate (ReplaceMe), not a silent personal macro
`
}
