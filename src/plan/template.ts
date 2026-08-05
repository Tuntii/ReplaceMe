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

  const paras = description
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 12)
  return paras.slice(0, 5)
}

/** Checkbox lines from a plan markdown file (AI or seed). */
export function extractPlanCheckboxes(planMarkdown: string): string[] {
  return planMarkdown
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^- \[[ xX]\]\s+/.test(l))
    .map((l) => l.replace(/^- \[[ xX]\]\s+/, "").trim())
    .filter(Boolean)
}

/**
 * Sections from a plan markdown (`## Title` → body).
 * Used to render Jira comments from the AI plan instead of a fixed template.
 */
export function extractPlanSections(
  planMarkdown: string,
): Array<{ title: string; body: string }> {
  const lines = planMarkdown.replace(/\r\n/g, "\n").split("\n")
  const sections: Array<{ title: string; body: string }> = []
  let current: { title: string; lines: string[] } | null = null

  const flush = () => {
    if (!current) return
    const body = current.lines.join("\n").trim()
    if (current.title || body) sections.push({ title: current.title, body })
    current = null
  }

  for (const line of lines) {
    const h = /^(#{1,3})\s+(.+)$/.exec(line)
    if (h) {
      flush()
      current = { title: h[2]!.trim(), lines: [] }
      continue
    }
    if (!current) current = { title: "", lines: [] }
    current.lines.push(line)
  }
  flush()
  return sections
}

/** First non-empty prose paragraph (not a checkbox, not a fence). */
export function extractPlanLead(planMarkdown: string): string | undefined {
  const stripped = planMarkdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^#.+$/gm, "")
  for (const block of stripped.split(/\n\s*\n/)) {
    const p = block.replace(/\s+/g, " ").trim()
    if (!p || p.startsWith("- [") || p.startsWith("```")) continue
    if (/^(URL:|Type:|Status:|Priority:)/i.test(p)) continue
    if (p.length < 20) continue
    return p.slice(0, 2000)
  }
  return undefined
}

/** Re-export strip helper for enrich (avoid circular imports via board-meta). */
export { stripBoardMeta } from "./board-meta.js"

/**
 * Fallback steps when AI is off — language-neutral English seed only.
 * Real language + craft is the AI plan pass.
 */
export function draftSteps(ticket: Ticket): string[] {
  const summary = ticket.summary.trim() || ticket.key
  const desc = (ticket.description || "").trim()
  const fromDesc = extractStepsFromDescription(desc)

  if (fromDesc.length > 1) {
    return fromDesc.map((s) => s.replace(/^\[ \]\s*/, ""))
  }

  if (fromDesc.length === 1) {
    return [
      `Implement: ${summary}`,
      fromDesc[0]!,
      "Make the smallest change that satisfies the ticket",
      "Add or update tests if the project has a suite",
      "Verify locally before finishing",
    ]
  }

  return [
    `Implement: ${summary}`,
    "Find the right place in the repo and implement the ask",
    "Add or update tests if the project has a suite",
    "Run tests / typecheck and fix failures before finishing",
  ]
}

/**
 * Neutral seed plan. AI rewrites into a full engineering plan when plan_ai=true.
 */
export function renderPlan(t: Ticket, opts?: { repos?: string[] }): string {
  const steps = draftSteps(t)
  const desc = t.description?.trim()
  const repos = opts?.repos?.length ? opts.repos : t.repos
  const meta = [
    t.issueType && `Type: ${t.issueType}`,
    t.priority && `Priority: ${t.priority}`,
    `Status: ${t.status}`,
    t.dueDate && `Due: ${t.dueDate}`,
    t.labels?.length && `Labels: ${t.labels.join(", ")}`,
    t.components?.length && `Components: ${t.components.join(", ")}`,
  ]
    .filter(Boolean)
    .join(" · ")

  const reposBlock = repos?.length
    ? `## Repos\n\n${repos.map((r) => `- \`${r}\``).join("\n")}\n\n`
    : ""

  return `# ${t.key} — ${t.summary}

${meta}
URL: ${t.url}

## Problem / context

${desc || "(no description yet — expand from summary)"}

## Goal

${t.summary}

${reposBlock}## Approach

(TBD — AI will fill: technical strategy, key files, tradeoffs)

## Steps

${steps.map((s) => `- [ ] ${s}`).join("\n")}

## Test / verification

- [ ] Run project tests if a suite exists (or note SKIP with reason)
- [ ] Manually verify acceptance
- [ ] Check edge cases implied by the ticket

## Done when

- [ ] Acceptance from the ticket is met
- [ ] Commits mention \`${t.key}\`

## Out of scope

- (TBD)

## Risks & open questions

- (TBD)

## Ship notes

- Branch: \`replaceme/${t.key}\`
- Commits include \`${t.key}\`
- No push/merge from the worker
`
}
