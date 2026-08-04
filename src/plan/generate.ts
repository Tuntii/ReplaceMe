import fs from "node:fs"
import path from "node:path"
import type { Config } from "../config/load.js"
import type { Run } from "../domain/types.js"
import { logsDir, plansDir } from "../store/runs.js"
import { runOpencode } from "../worker/opencode.js"
import { renderPlan } from "./template.js"

/**
 * Always rewrite the plan from the current ticket snapshot.
 * Optional AI pass refines steps against the real repo.
 */
export async function generatePlan(run: Run, cfg: Config, opts: { ai: boolean }): Promise<string> {
  fs.mkdirSync(plansDir(), { recursive: true })
  const file = path.join(plansDir(), `${run.key}.md`)
  fs.writeFileSync(file, renderPlan(run.ticket))
  if (opts.ai) {
    const desc = (run.ticket.description || "").slice(0, 2000)
    const prompt = `You are drafting an implementation plan for a coding agent working in THIS repository (inspect files first).

Ticket: ${run.key}
Summary: ${run.ticket.summary}
Description:
${desc || "(none)"}

Rewrite the plan file at ${file}:
- Inspect the repo (it may be nearly empty — that is fine).
- Propose concrete steps with real paths you will create or edit (e.g. index.html).
- Keep markdown sections: Goal, Context, Plan (checkboxes), Constraints.
- Stay within the ticket scope. Minimal viable delivery.
Only edit that plan file.`
    await runOpencode(cfg.opencode_bin, cfg.repo, prompt, path.join(logsDir(), `${run.key}-plan.log`))
  }
  return file
}
