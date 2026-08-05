/**
 * After plan: enrich the Jira card from AI board-meta + plan steps.
 * Description / subtask prose come from the plan AI (ticket language).
 */
import type { Ticket } from "../domain/types.js"
import {
  extractBoardMeta,
  normalizeSubtasks,
  sanitizeLabels,
  type BoardMeta,
  type NormalizedSubtask,
} from "../plan/board-meta.js"
import { extractPlanCheckboxes, extractPlanLead, stripBoardMeta } from "../plan/template.js"
import type { JiraClient } from "./client.js"
import { adfDoc, bulletList, heading, paragraph, text } from "./adf-build.js"
import { DESC_MARKER, markdownToAdf } from "./md-adf.js"

export interface EnrichResult {
  labelsAdded: string[]
  dueDateSet?: string
  descriptionUpdated: boolean
  subtasksCreated: string[]
  errors: string[]
  meta?: BoardMeta
}

function isoDatePlusDays(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function isSubtaskType(issueType?: string): boolean {
  if (!issueType) return false
  return /sub[-\s]?task/i.test(issueType)
}

function sparseDescription(desc: string): boolean {
  const t = desc.replace(DESC_MARKER, "").trim()
  return t.length < 80
}

/** Build description_md fallback from the human-readable plan when AI omitted board text. */
function descriptionFromPlan(planMarkdown: string, ticket: Ticket): string {
  const clean = stripBoardMeta(planMarkdown)
  const lead = extractPlanLead(clean)
  const steps = extractPlanCheckboxes(clean).slice(0, 10)
  const parts = [
    `## ${ticket.key} — ${ticket.summary}`,
    "",
    lead || ticket.summary,
    "",
  ]
  if (steps.length) {
    parts.push("## Plan", ...steps.map((s) => `- ${s}`), "")
  }
  return parts.join("\n")
}

/** Best-effort board hygiene after a plan is drafted. Never throws to caller. */
export async function enrichIssueAfterPlan(
  client: JiraClient,
  ticket: Ticket,
  planMarkdown: string,
  opts?: { maxSubtasks?: number; defaultDueDays?: number },
): Promise<EnrichResult> {
  const result: EnrichResult = {
    labelsAdded: [],
    descriptionUpdated: false,
    subtasksCreated: [],
    errors: [],
  }
  const maxSub = opts?.maxSubtasks ?? 8
  const defaultDue = opts?.defaultDueDays ?? 5
  const meta = extractBoardMeta(planMarkdown)
  result.meta = meta
  const steps = extractPlanCheckboxes(planMarkdown).slice(0, maxSub)

  // --- labels ---
  const labels = new Set(ticket.labels ?? [])
  const wanted = sanitizeLabels([BOT_LABEL_SAFE(meta), ...(meta?.labels ?? [])])
  for (const l of wanted) {
    if (!labels.has(l)) {
      labels.add(l)
      result.labelsAdded.push(l)
    }
  }

  const fields: Record<string, unknown> = {}
  if (result.labelsAdded.length) {
    fields.labels = [...labels]
  }

  // --- due date ---
  if (!ticket.dueDate) {
    const days = meta?.due_in_days ?? defaultDue
    if (days && days > 0) {
      const due = isoDatePlusDays(days)
      fields.duedate = due
      result.dueDateSet = due
    }
  }

  // --- description ---
  const desc = (ticket.description || "").trim()
  const descriptionMd =
    meta?.description_md?.trim() ||
    (sparseDescription(desc) ? descriptionFromPlan(planMarkdown, ticket) : "")

  const shouldWriteFull =
    Boolean(descriptionMd) &&
    !desc.includes(DESC_MARKER) &&
    (sparseDescription(desc) || meta?.rewrite_description === true)

  if (shouldWriteFull && descriptionMd) {
    fields.description = markdownToAdf(descriptionMd, { withMarker: true })
    result.descriptionUpdated = true
  } else if (
    !result.descriptionUpdated &&
    desc &&
    !desc.includes(DESC_MARKER) &&
    !sparseDescription(desc) &&
    (steps.length > 0 || descriptionMd)
  ) {
    // Preserve human prose; append plan digest (prefer AI description_md if any)
    const appendBody =
      descriptionMd?.trim() ||
      [
        "## ReplaceMe plan",
        ...steps.map((s) => `- ${s}`),
        ...(meta?.acceptance?.length
          ? ["", "### Acceptance", ...meta.acceptance.map((a) => `- ${a}`)]
          : []),
      ].join("\n")

    fields.description = adfDoc(
      ...desc
        .split(/\n\s*\n/)
        .map((p) => p.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 16)
        .map((p) => paragraph(text(p.slice(0, 2000)))),
      paragraph(text("---")),
      ...(markdownToAdf(appendBody, { withMarker: true }).content as AdfNodeLike[]),
    )
    result.descriptionUpdated = true
  }

  if (Object.keys(fields).length) {
    try {
      await client.updateIssue(ticket.key, fields)
    } catch (e) {
      result.errors.push(`updateIssue: ${e instanceof Error ? e.message : e}`)
      result.descriptionUpdated = false
      if (fields.labels) {
        try {
          await client.updateIssue(ticket.key, { labels: fields.labels })
        } catch (e2) {
          result.errors.push(`labels: ${e2 instanceof Error ? e2.message : e2}`)
        }
      }
      if (fields.duedate) {
        try {
          await client.updateIssue(ticket.key, { duedate: fields.duedate })
        } catch (e2) {
          result.errors.push(`duedate: ${e2 instanceof Error ? e2.message : e2}`)
          result.dueDateSet = undefined
        }
      }
      // description alone retry
      if (fields.description) {
        try {
          await client.updateIssue(ticket.key, { description: fields.description })
          result.descriptionUpdated = true
        } catch (e2) {
          result.errors.push(`description: ${e2 instanceof Error ? e2.message : e2}`)
        }
      }
    }
  }

  // --- subtasks ---
  if (isSubtaskType(ticket.issueType)) {
    return result
  }

  let subs: NormalizedSubtask[] | undefined
  const normalized = normalizeSubtasks(meta?.subtasks)
  if (meta && "subtasks" in meta) {
    if (meta.subtasks === null) {
      subs = steps.length >= 2 ? steps.map((s) => ({ summary: s })) : []
    } else if (normalized) {
      subs = normalized
    }
  } else if (steps.length >= 2) {
    const t = (ticket.issueType || "Task").toLowerCase()
    if (!t.includes("bug") && !t.includes("hata")) {
      subs = steps.map((s) => ({ summary: s }))
    }
  }

  if (subs?.length && client.createSubtask) {
    for (const sub of subs.slice(0, maxSub)) {
      const summary = sub.summary.replace(/^\[ \]\s*/, "").trim()
      if (!summary) continue
      try {
        const key = await client.createSubtask(
          ticket.key,
          summary.length > 180 ? `${summary.slice(0, 177)}…` : summary,
          sub.description
            ? { description: sub.description.slice(0, 8000) }
            : undefined,
        )
        if (key) result.subtasksCreated.push(key)
      } catch (e) {
        result.errors.push(`subtask: ${e instanceof Error ? e.message : e}`)
        break
      }
    }
  }

  return result
}

function BOT_LABEL_SAFE(_meta?: BoardMeta): string {
  return "replaceme"
}

type AdfNodeLike = Record<string, unknown>
