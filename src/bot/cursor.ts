import fs from "node:fs"
import path from "node:path"
import { home } from "../store/runs.js"

export interface CursorFile {
  /** issue key → last fully processed comment id */
  lastCommentId: Record<string, string>
  /** issues we have already bootstrapped (history skipped once) */
  seenIssues: Record<string, true>
}

function emptyCursor(): CursorFile {
  return { lastCommentId: {}, seenIssues: {} }
}

function cursorPath(): string {
  return path.join(home(), "cursor.json")
}

export function loadCursor(): CursorFile {
  const file = cursorPath()
  if (!fs.existsSync(file)) return emptyCursor()
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<CursorFile>
    return {
      lastCommentId: raw.lastCommentId ?? {},
      seenIssues: raw.seenIssues ?? {},
    }
  } catch {
    return emptyCursor()
  }
}

export function saveCursor(cursor: CursorFile): void {
  fs.mkdirSync(home(), { recursive: true })
  const file = cursorPath()
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(cursor, null, 2))
  fs.renameSync(tmp, file)
}

export function getLastCommentId(cursor: CursorFile, key: string): string | undefined {
  return cursor.lastCommentId[key]
}

export function isIssueSeen(cursor: CursorFile, key: string): boolean {
  return Boolean(cursor.seenIssues[key])
}

export function markIssueSeen(cursor: CursorFile, key: string): CursorFile {
  return {
    ...cursor,
    seenIssues: { ...cursor.seenIssues, [key]: true },
  }
}

export function setLastCommentId(cursor: CursorFile, key: string, id: string): CursorFile {
  return {
    ...cursor,
    lastCommentId: { ...cursor.lastCommentId, [key]: id },
  }
}
