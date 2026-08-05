/**
 * Machine block the plan AI appends so we can enrich the Jira card.
 *
 * ```replaceme-board
 * {
 *   "labels": ["replaceme","ui"],
 *   "due_in_days": 4,
 *   "description_md": "…",
 *   "subtasks": [{ "summary": "…", "description": "…" }]
 * }
 * ```
 */
import { z } from "zod"

const SubtaskZ = z.union([
  z.string().min(1),
  z.object({
    summary: z.string().min(1),
    /** Markdown / plain prose for the sub-task description */
    description: z.string().optional(),
  }),
])

const BoardMetaZ = z.object({
  labels: z.array(z.string()).optional(),
  /** 1–21; omit to leave due date alone or use default */
  due_in_days: z.number().int().min(1).max(21).optional(),
  components: z.array(z.string()).optional(),
  /**
   * Sub-tasks. Prefer `{ summary, description }`.
   * Empty array = create none. Omit = derive thin titles from plan checkboxes.
   */
  subtasks: z.array(SubtaskZ).nullable().optional(),
  /**
   * When true, write description_md onto the parent issue if empty/sparse,
   * or when human text is short. Never wipe a long human description unless
   * it still lacks our marker and we only append.
   */
  rewrite_description: z.boolean().optional(),
  /**
   * Full issue description (ticket language): problem, scope, acceptance.
   * Prefer 150–600 words of useful card text, not one line.
   */
  description_md: z.string().optional(),
  /** Acceptance criteria for comment UI */
  acceptance: z.array(z.string()).optional(),
  /** Optional out-of-scope bullets for comment */
  out_of_scope: z.array(z.string()).optional(),
  /** Optional risk / note bullets */
  risks: z.array(z.string()).optional(),
})

export type BoardMeta = z.infer<typeof BoardMetaZ>

export interface NormalizedSubtask {
  summary: string
  description?: string
}

export function normalizeSubtasks(
  raw: BoardMeta["subtasks"] | undefined,
): NormalizedSubtask[] | undefined {
  if (raw === undefined) return undefined
  if (raw === null) return undefined
  return raw.map((s) =>
    typeof s === "string"
      ? { summary: s.trim() }
      : {
          summary: s.summary.trim(),
          description: s.description?.trim() || undefined,
        },
  ).filter((s) => s.summary.length > 0)
}

const FENCE_RE = /```replaceme-board\s*([\s\S]*?)```/i

export function extractBoardMeta(planMarkdown: string): BoardMeta | undefined {
  const m = FENCE_RE.exec(planMarkdown)
  if (!m) return undefined
  try {
    const raw = JSON.parse(m[1]!.trim())
    const parsed = BoardMetaZ.safeParse(raw)
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

/** Strip machine fence so humans/agents don't treat it as plan prose. */
export function stripBoardMeta(planMarkdown: string): string {
  return planMarkdown.replace(FENCE_RE, "").replace(/\n{3,}/g, "\n\n").trim() + "\n"
}

/** Sanitize labels for Jira (lowercase-ish, no spaces). */
export function sanitizeLabels(labels: string[], max = 8): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of labels) {
    const l = raw
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9._\u00c0-\u024f-]/gi, "")
      .slice(0, 40)
    if (!l || seen.has(l)) continue
    seen.add(l)
    out.push(l)
    if (out.length >= max) break
  }
  return out
}
