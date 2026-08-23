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
import { extractBoardMeta } from "../plan/board-meta.js"
import {
  draftSteps,
  extractPlanCheckboxes,
  extractPlanLead,
  extractPlanSections,
} from "../plan/template.js"

function sectionBullets(body: string, max = 12): string[] {
  return body
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•]\s+/, "").replace(/^- \[[ xX]\]\s+/, "").replace(/^\d+[.)]\s+/, "").trim())
    .filter((l) => l.length > 2 && !l.startsWith("```") && !l.startsWith("#"))
    .slice(0, max)
}

function proseBlocks(body: string, maxParas = 3): string[] {
  return body
    .replace(/```[\s\S]*?```/g, "")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 24 && !p.startsWith("- [") && !/^[-*•]/.test(p))
    .slice(0, maxParas)
    .map((p) => p.slice(0, 1800))
}

function findSection(
  sections: Array<{ title: string; body: string }>,
  re: RegExp,
): { title: string; body: string } | undefined {
  return sections.find((s) => re.test(s.title))
}

/**
 * Plan comment built from the plan file (AI-owned language).
 * Renders multiple plan sections so the Jira thread feels like a real spec review.
 */
export function formatPlanAdf(ticket: Ticket, planMarkdown?: string): AdfNode {
  const raw = planMarkdown?.trim() ?? ""
  const meta = raw ? extractBoardMeta(raw) : undefined
  const steps = raw ? extractPlanCheckboxes(raw) : draftSteps(ticket)
  const finalSteps = steps.length > 0 ? steps : draftSteps(ticket)
  const lead = raw ? extractPlanLead(raw) : undefined
  const sections = raw ? extractPlanSections(raw) : []

  const problem = findSection(sections, /problem|context|bağlam|sorun|neden/i)
  const approach = findSection(sections, /approach|yaklaş|strategy|strateji|teknik/i)
  const doneSection = findSection(sections, /done when|acceptance|nasıl|kabul|tamamlan|doğrula/i)
  const oosSection = findSection(sections, /out of scope|kapsam dışı|olmayan/i)
  const riskSection = findSection(sections, /risk|open question|soru|açık/i)
  const testSection = findSection(sections, /test|verif|doğrula/i)

  const acceptance =
    meta?.acceptance?.length
      ? meta.acceptance
      : doneSection
        ? sectionBullets(doneSection.body, 10)
        : []
  const outOfScope =
    meta?.out_of_scope?.length
      ? meta.out_of_scope
      : oosSection
        ? sectionBullets(oosSection.body, 6)
        : []
  const risks =
    meta?.risks?.length
      ? meta.risks
      : riskSection
        ? sectionBullets(riskSection.body, 6)
        : []

  const metaBits = [
    ticket.issueType,
    ticket.priority,
    ticket.status,
    ticket.dueDate && `due ${ticket.dueDate}`,
    ticket.labels?.length && ticket.labels.join(", "),
  ].filter(Boolean)

  const nodes: AdfNode[] = [
    botMarkerParagraph(),
    panel(
      "info",
      paragraph(strong("ReplaceMe"), text("  ·  plan ready")),
      paragraph(
        text("Next: "),
        code("rpm approve"),
        text(" (implement + PR) or "),
        code("rpm reject"),
        text(" (cancel)"),
      ),
    ),
    heading(3, `${ticket.key} — ${ticket.summary}`),
  ]

  if (metaBits.length) {
    nodes.push(paragraph(em(metaBits.join(" · "))))
  }

  if (ticket.repos?.length) {
    nodes.push(heading(4, "Repos"), bulletList(...ticket.repos))
  }

  // Context / problem (richer than a single lead line)
  const contextParas = problem
    ? proseBlocks(problem.body, 4)
    : lead
      ? [lead]
      : [ticket.summary]
  nodes.push(heading(4, "Context"))
  for (const p of contextParas) nodes.push(paragraph(text(p)))

  if (approach) {
    const ap = proseBlocks(approach.body, 3)
    if (ap.length) {
      nodes.push(heading(4, "Approach"))
      for (const p of ap) nodes.push(paragraph(text(p)))
    }
  }

  nodes.push(heading(4, "Steps"), bulletList(...finalSteps.map((s) => s.slice(0, 500))))

  if (testSection) {
    const tb = sectionBullets(testSection.body, 8)
    if (tb.length) nodes.push(heading(4, "Verification"), bulletList(...tb))
  }

  if (acceptance.length) {
    nodes.push(heading(4, "Done when"), bulletList(...acceptance.map((s) => s.slice(0, 400))))
  }
  if (outOfScope.length) {
    nodes.push(heading(4, "Out of scope"), bulletList(...outOfScope.map((s) => s.slice(0, 300))))
  }
  if (risks.length) {
    nodes.push(heading(4, "Risks / questions"), bulletList(...risks.map((s) => s.slice(0, 300))))
  }

  nodes.push(
    heading(4, "Ship notes"),
    bulletList(
      `Branch: replaceme/${ticket.key}`,
      `Commits include ${ticket.key}`,
      "Worker does not push/merge — human merges the PR",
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
      code("rpm plan"),
      text(" · "),
      code("rpm approve"),
      text(" · "),
      code("rpm status"),
      text(" · "),
      code("rpm config"),
      text(" · "),
      code("rpm help"),
    ),
  )
  return adfDoc(...lines)
}

/** Live config snapshot for `rpm config`. */
export function formatConfigAdf(cfg: {
  opencode_bin: string
  opencode_model?: string
  plan_ai: boolean
  auto_plan_on_assign: boolean
  run_tests: boolean
  auto_review: boolean
  poll_interval_sec: number
  project: string
  github_repo?: string
  repo: string
}): AdfNode {
  const model = cfg.opencode_model?.trim() || "(OpenCode default)"
  return adfDoc(
    botMarkerParagraph(),
    panel(
      "note",
      paragraph(strong("ReplaceMe"), text("  ·  config")),
      paragraph(text("Runtime knobs — change with "), code("rpm config <key> <value>")),
    ),
    bulletList(
      `model: ${model}`,
      `plan_ai: ${cfg.plan_ai ? "on" : "off"}`,
      `auto_plan: ${cfg.auto_plan_on_assign ? "on" : "off"}`,
      `tests: ${cfg.run_tests ? "on" : "off"}`,
      `review: ${cfg.auto_review ? "on" : "off"}`,
      `poll: ${cfg.poll_interval_sec}s`,
      `opencode: ${cfg.opencode_bin}`,
      `project: ${cfg.project}`,
      `github_repo: ${cfg.github_repo ?? "(legacy path only)"}`,
      `workspace: ${cfg.repo}`,
    ),
    heading(4, "Set"),
    bulletList(
      "rpm config model provider/model",
      "rpm config model clear",
      "rpm config plan_ai on|off",
      "rpm config auto_plan on|off",
      "rpm config tests on|off",
      "rpm config review on|off",
      "rpm config poll 15",
    ),
  )
}

export function formatHelpAdf(): AdfNode {
  return adfDoc(
    botMarkerParagraph(),
    panel(
      "info",
      paragraph(strong("ReplaceMe"), text("  ·  help")),
      paragraph(text("Jira commands (prefix "), code("rpm"), text(")")),
    ),
    bulletList(
      "rpm plan — draft plan",
      "rpm approve — implement → test → PR → review",
      "rpm reject / rpm stop — cancel",
      "rpm status — FSM state + PR",
      "rpm resume — continue after failure",
      "rpm config — show / set runtime settings (model, plan_ai, …)",
      "rpm help — this message",
    ),
  )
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

/**
 * Short "plan ready" note for when the spec already lives on the card
 * (description + subtasks). The wall-of-text plan comment is only a fallback
 * for when enrichment could not write it there.
 */
export function formatPlanReadyAdf(opts: {
  descriptionUpdated: boolean
  subtasks: string[]
  inProgressStatus: string
  planPath?: string
}): AdfNode {
  const where = opts.subtasks.length
    ? `description and ${opts.subtasks.length} subtask(s): ${opts.subtasks.join(", ")}`
    : "description"
  const nodes: AdfNode[] = [
    botMarkerParagraph(),
    panel(
      "success",
      paragraph(strong("ReplaceMe"), text("  ·  plan ready")),
      paragraph(text(`Spec is on this card — see the ${where}.`)),
    ),
    paragraph(
      text("Approve by moving this card to "),
      strong(opts.inProgressStatus),
      text(", or comment "),
      code("rpm approve"),
      text(". "),
      code("rpm reject"),
      text(" cancels."),
    ),
  ]
  if (opts.planPath) {
    nodes.push(paragraph(em(`Full plan ships with the branch as ${opts.planPath}.`)))
  }
  return adfDoc(...nodes)
}
