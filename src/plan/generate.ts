import fs from "node:fs"
import path from "node:path"
import type { Config } from "../config/load.js"
import type { Run } from "../domain/types.js"
import { logsDir, plansDir } from "../store/runs.js"
import { resolveRepoPath } from "../git/workspace.js"
import { runOpencode } from "../worker/opencode.js"
import { renderPlan } from "./template.js"

/**
 * Always write a seed plan, then (when ai) let OpenCode fully rewrite it —
 * a real engineering plan + board meta for Jira description/subtasks.
 */
export async function generatePlan(run: Run, cfg: Config, opts: { ai: boolean }): Promise<string> {
  fs.mkdirSync(plansDir(), { recursive: true })
  const file = path.join(plansDir(), `${run.key}.md`)
  const repos =
    run.ticket.repos?.length
      ? run.ticket.repos
      : run.repos?.map((r) => r.github_repo).filter(Boolean) ?? []
  fs.writeFileSync(file, renderPlan(run.ticket, { repos }))
  if (opts.ai) {
    const desc = (run.ticket.description || "").slice(0, 6000)
    const repoLine = repos.length
      ? `Repositories (multi-repo possible):\n${repos.map((r) => `- ${r}`).join("\n")}`
      : "Repository: (single configured workspace)"
    let planDir: string
    try {
      planDir = repos[0]
        ? resolveRepoPath({ github_repo: repos[0], repo: cfg.repo })
        : resolveRepoPath(cfg)
    } catch {
      planDir = cfg.repo
    }
    const prompt = `You are a senior engineer writing a **full implementation plan** for coding agent ReplaceMe.
This is spec-driven work: the plan is the contract humans approve before code.

Ticket: ${run.key}
Summary: ${run.ticket.summary}
Type: ${run.ticket.issueType ?? "?"} · Priority: ${run.ticket.priority ?? "?"}
Existing labels: ${(run.ticket.labels ?? []).join(", ") || "(none)"}
Components: ${(run.ticket.components ?? []).join(", ") || "(none)"}
Due: ${run.ticket.dueDate ?? "(none)"}
${repoLine}

Ticket description (source of truth for language + intent):
---
${desc || "(empty — invent a clear product description from the summary, still grounded)"}
---

Rewrite ONLY the file at:
${file}

══════════════════════════════════════
LANGUAGE
══════════════════════════════════════
- Mirror the ticket language (Turkish → natural Turkish; English → natural English).
- You own all wording. No dictionary-translated feel. No fixed bilingual template.

══════════════════════════════════════
PLAN FILE (human-readable, RICH)
══════════════════════════════════════
Write a **broad, useful plan** — not a thin 3-bullet sketch. Aim for something a teammate could execute without re-asking product questions.

Suggested structure (adapt titles to the ticket language; keep substance):

1. **Title** — \`# ${run.key} — …\`
2. **Problem / context** — 1–3 short paragraphs: who hurts, what exists today, why now
3. **Goal** — outcome in one clear paragraph
4. **Approach** — technical strategy, key decisions, alternatives rejected (brief)
5. **Repos / surfaces** — which packages, apps, or services change
6. **Steps** — 5–12 concrete checkboxes \`- [ ] …\`
   - Real paths/files when you can see them in the workspace
   - Multi-repo: prefix with repo short name
   - Order by dependency (setup → core → polish → verify)
7. **Test / verification** — how we know it works (commands, manual checks, edge cases)
8. **Done when / acceptance** — testable bullets
9. **Out of scope** — explicit non-goals (keeps the PR small)
10. **Risks & open questions** — honest risks; questions for the human if needed
11. **Ship notes** — branch \`replaceme/${run.key}\`, commits must mention ${run.key}, no push/merge from worker

Depth rules:
- Prefer specific over generic ("edit \`src/foo/Bar.tsx\` login redirect" not "update the frontend").
- If the ticket is small, still write full context + acceptance; fewer steps is fine.
- If the ticket is large, break into clear phases; do not hide scope.
- Stay inside ticket intent — expand clarity, not feature fantasy.

══════════════════════════════════════
BOARD MACHINE BLOCK (required, end of file)
══════════════════════════════════════
Append exactly one fenced JSON block the bot applies to Jira:

\`\`\`replaceme-board
{
  "labels": ["replaceme", "optional-tags"],
  "due_in_days": 5,
  "components": [],
  "rewrite_description": true,
  "description_md": "… full parent issue description …",
  "acceptance": ["…", "…"],
  "out_of_scope": ["…"],
  "risks": ["…"],
  "subtasks": [
    {
      "summary": "Short actionable title",
      "description": "2–6 sentences: what to do, where, done when for THIS subtask"
    }
  ]
}
\`\`\`

JSON rules:
- **description_md** (required, rich): Write a proper Jira issue description in the ticket language.
  Include: context, goal, acceptance bullets, and high-level approach.
  Length: enough that a PM/dev understands the card without the comment (~120–500 words).
  Markdown ok (## headings, - bullets). No secrets.
- **rewrite_description**: true when current ticket description is empty/thin/outdated; false only if the human description is already excellent and you only add subtasks.
- **subtasks**: 2–8 work packages when the work splits naturally (story/task/epic).
  Use [] only for a tiny single-fix bug.
  Each item MUST be an object with **summary** (≤80 chars, verb-led) and **description** (real prose, not a copy of the title).
  Subtask descriptions should be self-contained mini-specs for that slice.
- **labels**: always include "replaceme"; add 1–4 meaningful tags.
- **due_in_days**: 1–14 realistic target if no due date.
- **acceptance** / **out_of_scope** / **risks**: short arrays for the plan comment UI.

Only edit that plan file. Valid JSON inside the fence (no trailing commas, escape newlines in strings as \\n).`
    await runOpencode(
      cfg.opencode_bin,
      planDir,
      prompt,
      path.join(logsDir(), `${run.key}-plan.log`),
      { model: cfg.opencode_model },
    )
  }
  return file
}
