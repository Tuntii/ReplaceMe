import fs from "node:fs"
import path from "node:path"
import { home } from "./runs.js"

export class WipError extends Error {}

interface Lock {
  key: string
  pid: number
  at: string
}

function lockFile(): string {
  return path.join(home(), "lock")
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** WIP=1: at most one ticket in flight. Reentrant for the same key; stale locks (dead pid) are stolen. */
export function acquireLock(key: string): void {
  fs.mkdirSync(home(), { recursive: true })
  const file = lockFile()
  if (fs.existsSync(file)) {
    const held = JSON.parse(fs.readFileSync(file, "utf8")) as Lock
    if (held.key !== key && pidAlive(held.pid)) {
      throw new WipError(`WIP=1: finish ${held.key} first (lock held since ${held.at})`)
    }
    if (held.key !== key && !pidAlive(held.pid)) {
      // stale lock from a crashed process on another key — still refuse silently
      // stealing across keys; the human decides which ticket is in flight.
      throw new WipError(`WIP=1: stale lock for ${held.key} — resume it or delete ${file}`)
    }
  }
  const lock: Lock = { key, pid: process.pid, at: new Date().toISOString() }
  fs.writeFileSync(file, JSON.stringify(lock))
}

export function releaseLock(key: string): void {
  const file = lockFile()
  if (!fs.existsSync(file)) return
  const held = JSON.parse(fs.readFileSync(file, "utf8")) as Lock
  if (held.key === key) fs.rmSync(file)
}

/** Key of the ticket currently holding the WIP lock, if any. Stale locks count: acquireLock refuses those too. */
export function lockHolder(): string | undefined {
  const file = lockFile()
  if (!fs.existsSync(file)) return undefined
  try {
    return (JSON.parse(fs.readFileSync(file, "utf8")) as Lock).key
  } catch {
    return undefined
  }
}
