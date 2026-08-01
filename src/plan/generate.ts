import fs from "node:fs"
import path from "node:path"
import type { Config } from "../config/load.js"
import type { Run } from "../domain/types.js"
import { logsDir, plansDir } from "../store/runs.js"
import { runOpencode } from "../worker/opencode.js"
import { renderPlan } from "./template.js"

/** Write the plan template; optionally let opencode refine it in place. */
export async function generatePlan(run: Run, cfg: Config, opts: { ai: boolean }): Promise<string> {
  fs.mkdirSync(plansDir(), { recursive: true })
  const file = path.join(plansDir(), `${run.key}.md`)
  if (!fs.existsSync(file)) fs.writeFileSync(file, renderPlan(run.ticket))
  if (opts.ai) {
    const prompt = `Read the repository and rewrite the plan file at ${file} for Jira ticket ${run.key} ("${run.ticket.summary}"). Replace the placeholder steps with concrete, minimal implementation steps referencing real files. Keep the same markdown structure. Only edit that file.`
    await runOpencode(cfg.opencode_bin, cfg.repo, prompt, path.join(logsDir(), `${run.key}-plan.log`))
  }
  return file
}
