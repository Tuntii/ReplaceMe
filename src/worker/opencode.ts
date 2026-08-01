import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

export class WorkerError extends Error {}

/**
 * Spawn `opencode run --auto` in the worktree, teeing output to a log file.
 * --auto can approve tool use — only ever pointed at the isolated worktree.
 */
export function runOpencode(bin: string, dir: string, prompt: string, logPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(logPath), { recursive: true })
  const log = fs.createWriteStream(logPath, { flags: "a" })
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["run", "--auto", "--dir", dir, prompt], { stdio: ["ignore", "pipe", "pipe"] })
    child.stdout.pipe(log)
    child.stderr.pipe(log)
    child.stdout.pipe(process.stdout)
    child.on("error", (err) => reject(new WorkerError(`failed to spawn ${bin}: ${err.message}`)))
    child.on("close", (code) => {
      log.end()
      if (code === 0) resolve()
      else reject(new WorkerError(`worker exited ${code} — see log: ${logPath}`))
    })
  })
}
