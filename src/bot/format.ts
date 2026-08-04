import type { Ticket } from "../domain/types.js"
import {
  adfDoc,
  botMarkerParagraph,
  bulletList,
  code,
  em,
  heading,
  panel,
  paragraph,
  strong,
  text,
  type AdfNode,
} from "../jira/adf-build.js"
import { draftSteps } from "../plan/template.js"

/**
 * Pretty, work-specific plan comment — structured ADF, not a raw markdown dump.
 * Steps come from the ticket (summary / description), not a dummy "step 1".
 */
export function formatPlanAdf(ticket: Ticket, planMarkdown?: string): AdfNode {
  const steps = draftSteps(ticket)
  // If AI rewrote the plan file, prefer checkbox lines from that file
  const fromFile = planMarkdown
    ? planMarkdown
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /^- \[[ xX]\]\s+/.test(l))
        .map((l) => l.replace(/^- \[[ xX]\]\s+/, "").trim())
        .filter(Boolean)
    : []
  const finalSteps = fromFile.length > 0 ? fromFile : steps

  const desc = ticket.description?.trim()
  const metaBits = [ticket.issueType, ticket.priority, ticket.status].filter(Boolean)

  const nodes: AdfNode[] = [
    botMarkerParagraph(),
    panel(
      "info",
      paragraph(strong("ReplaceMe"), text("  ·  plan ready")),
      paragraph(
        text("Next: "),
        code("rm approve"),
        text(" (implement + PR) or "),
        code("rm reject"),
        text(" (cancel)"),
      ),
    ),
    heading(3, `${ticket.key} — ${ticket.summary}`),
  ]

  if (metaBits.length) {
    nodes.push(paragraph(em(metaBits.join(" · "))))
  }

  nodes.push(heading(4, "Goal"), paragraph(text(ticket.summary)))

  nodes.push(heading(4, "From the ticket"))
  if (desc) {
    // Split long description into short paragraphs for readability
    for (const p of desc.split(/\n\s*\n/).map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean)) {
      nodes.push(paragraph(text(p.slice(0, 1500))))
    }
  } else {
    nodes.push(
      paragraph(
        em("No description on this issue. Steps below are inferred from the summary only."),
      ),
    )
  }

  nodes.push(heading(4, "Proposed steps"), bulletList(...finalSteps.map((s) => s)))

  nodes.push(
    heading(4, "Constraints"),
    bulletList(
      `Branch: replaceme/${ticket.key}`,
      "Commit only — never push or merge from the worker",
      "Smallest change that closes the ticket",
    ),
  )

  return adfDoc(...nodes)
}

export function formatStatusAdf(
  key: string,
  state: string,
  extra?: { prUrl?: string; error?: string; planPath?: string },
): AdfNode {
  const lines: AdfNode[] = [
    botMarkerParagraph(),
    panel(
      "note",
      paragraph(strong("ReplaceMe"), text("  ·  status")),
      paragraph(text(`${key} is `), strong(state)),
    ),
  ]
  const bullets: string[] = []
  if (extra?.prUrl) bullets.push(`PR: ${extra.prUrl}`)
  if (extra?.planPath) bullets.push(`Plan file: ${extra.planPath}`)
  if (extra?.error) bullets.push(`Error: ${extra.error}`)
  if (bullets.length) lines.push(bulletList(...bullets))
  lines.push(
    paragraph(
      text("Commands: "),
      code("rm plan"),
      text(" · "),
      code("rm approve"),
      text(" · "),
      code("rm reject"),
      text(" · "),
      code("rm status"),
      text(" · "),
      code("rm resume"),
      text(" · "),
      code("rm stop"),
    ),
  )
  return adfDoc(...lines)
}

export function formatSimpleAdf(
  kind: "info" | "success" | "warning" | "error" | "note",
  title: string,
  message: string,
): AdfNode {
  return adfDoc(
    botMarkerParagraph(),
    panel(kind, paragraph(strong("ReplaceMe"), text(`  ·  ${title}`)), paragraph(text(message))),
  )
}

export function formatProgressAdf(message: string): AdfNode {
  return formatSimpleAdf("info", "working", message)
}

export function formatDoneAdf(prUrl: string): AdfNode {
  return adfDoc(
    botMarkerParagraph(),
    panel(
      "success",
      paragraph(strong("ReplaceMe"), text("  ·  done")),
      paragraph(text("Pull request: "), text(prUrl)),
    ),
    paragraph(text("Merge stays human.")),
  )
}

export function formatErrorAdf(title: string, message: string, hint?: string): AdfNode {
  const nodes: AdfNode[] = [
    botMarkerParagraph(),
    panel("error", paragraph(strong("ReplaceMe"), text(`  ·  ${title}`)), paragraph(text(message))),
  ]
  if (hint) nodes.push(paragraph(em(hint)))
  return adfDoc(...nodes)
}

/** Used when orchestrate posts "PR: url" — upgrade to a clean success note. */
export function formatPrOpenedAdf(prUrl: string): AdfNode {
  return adfDoc(
    botMarkerParagraph(),
    panel(
      "success",
      paragraph(strong("ReplaceMe"), text("  ·  PR opened")),
      paragraph(text(prUrl)),
    ),
  )
}
