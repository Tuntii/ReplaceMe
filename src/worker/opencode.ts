import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

export class WorkerError extends Error {}

export interface RunOpencodeOpts {
  /** `provider/model` — passed as `opencode run -m`. Empty = OpenCode default. */
  model?: string
}

/**
 * Spawn `opencode run --auto` in the worktree, teeing output to a log file.
 * --auto can approve tool use — only ever pointed at the isolated worktree.
 */
export function runOpencode(
  bin: string,
  dir: string,
  prompt: string,
  logPath: string,
  opts?: RunOpencodeOpts,
): Promise<void> {
  fs.mkdirSync(path.dirname(logPath), { recursive: true })
  const log = fs.createWriteStream(logPath, { flags: "a" })
  const args = ["run", "--auto", "--dir", dir]
  if (opts?.model?.trim()) {
    args.push("-m", opts.model.trim())
  }
  args.push(prompt)
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] })
    child.stdout.pipe(log)
    child.stderr.pipe(log)
    child.stdout.pipe(process.stdout)
    child.on("error", (err) => reject(new WorkerError(`failed to spawn ${bin}: ${err.message}`)))
    child.on("close", (code) => {
      const finish = () => {
        if (code === 0) resolve()
        else reject(new WorkerError(`worker exited ${code} — see log: ${logPath}`))
      }
      // Wait for the log stream to flush before resolving (tests clean up tmp dirs).
      log.end(finish)
    })
  })
}
