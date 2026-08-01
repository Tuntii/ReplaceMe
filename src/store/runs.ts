import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Run } from "../domain/types.js"

export function home(): string {
  return process.env.REPLACEME_HOME ?? path.join(os.homedir(), ".replaceme")
}

export function runsDir(): string {
  return path.join(home(), "runs")
}

export function plansDir(): string {
  return path.join(home(), "plans")
}

export function logsDir(): string {
  return path.join(home(), "logs")
}

export function loadRun(key: string): Run | undefined {
  const file = path.join(runsDir(), `${key}.json`)
  if (!fs.existsSync(file)) return undefined
  return JSON.parse(fs.readFileSync(file, "utf8")) as Run
}

export function saveRun(run: Run): void {
  fs.mkdirSync(runsDir(), { recursive: true })
  const file = path.join(runsDir(), `${run.key}.json`)
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(run, null, 2))
  fs.renameSync(tmp, file)
}

export function listRuns(): Run[] {
  if (!fs.existsSync(runsDir())) return []
  return fs
    .readdirSync(runsDir())
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(runsDir(), f), "utf8")) as Run)
}
