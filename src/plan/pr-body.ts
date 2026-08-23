/**
 * PR description from the approved plan — spec excerpt, not a bot slogan.
 */
import fs from "node:fs"
import type { Run } from "../domain/types.js"
import { extractBoardMeta, stripBoardMeta } from "./board-meta.js"
import { extractPlanCheckboxes, extractPlanLead, extractPlanSections } from "./template.js"
import { inRepoPlanPath } from "./in-repo.js"

function bullets(body: string, max = 10): string[] {
  return body
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•]\s+/, "").replace(/^- \[[ xX]\]\s+/, "").replace(/^\d+[.)]\s+/, "").trim())
    .filter((l) => l.length > 2 && !l.startsWith("```") && !l.startsWith("#"))
    .slice(0, max)
}

function findSection(sections: Array<{ title: string; body: string }>, re: RegExp) {
  return sections.find((s) => re.test(s.title))
}

function list(items: string[]): string {
  return items.map((i) => `- ${i}`).join("\n")
}

export function draftPrBody(
  run: Run,
  opts?: { githubRepo?: string; planMarkdown?: string },
): string {
  const raw =
    opts?.planMarkdown ??
    (run.planPath && fs.existsSync(run.planPath) ? fs.readFileSync(run.planPath, "utf8") : "")
  const clean = raw ? stripBoardMeta(raw) : ""
  const meta = raw ? extractBoardMeta(raw) : undefined
  const sections = clean ? extractPlanSections(clean) : []
  const steps = clean ? extractPlanCheckboxes(clean).slice(0, 12) : []
  const lead = clean ? extractPlanLead(clean) : undefined

  const goal =
    findSection(sections, /^(goal|ne yapılacak|what we.?re doing|hedef)/i)?.body.trim() ||
    lead ||
    run.ticket.summary

  const approach = findSection(sections, /approach|yaklaş|strategy|strateji/i)
  const done = findSection(sections, /done when|acceptance|kabul|tamamlan/i)
  const test = findSection(sections, /test|verif|doğrula/i)
  const oos = findSection(sections, /out of scope|kapsam dışı/i)

  const acceptance = meta?.acceptance?.length
    ? meta.acceptance
    : done
      ? bullets(done.body)
      : []
  const verification = test ? bullets(test.body) : []
  const outOfScope = meta?.out_of_scope?.length
    ? meta.out_of_scope
    : oos
      ? bullets(oos.body, 6)
      : []

  const goalPara = goal
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 3)
    .join("\n\n")
    .slice(0, 2000)

  const lines = [
    `**${run.key}** — ${run.ticket.summary}`,
    "",
    `[${run.key}](${run.ticket.url})`,
    opts?.githubRepo ? `Repo: \`${opts.githubRepo}\`` : "",
    "",
    "## Goal",
    "",
    goalPara || run.ticket.summary,
    "",
  ]

  if (approach) {
    const ap = approach.body.replace(/\s+/g, " ").trim().slice(0, 1200)
    if (ap.length > 20) {
      lines.push("## Approach", "", ap, "")
    }
  }

  if (steps.length) {
    lines.push("## Plan", "", list(steps), "")
  }

  if (acceptance.length) {
    lines.push("## Acceptance", "", list(acceptance), "")
  }

  if (verification.length) {
    lines.push("## Verification", "", list(verification), "")
  } else if (run.testSummary?.trim()) {
    lines.push("## Tests", "", run.testSummary.trim().slice(0, 1500), "")
  }

  if (outOfScope.length) {
    lines.push("## Out of scope", "", list(outOfScope), "")
  }

  lines.push(
    "---",
    "",
    `Spec on this branch: \`${inRepoPlanPath(run.key)}\``,
    "",
    "Merge stays human.",
  )

  return lines.filter((l, i, arr) => !(l === "" && arr[i - 1] === "")).join("\n").trim() + "\n"
}
