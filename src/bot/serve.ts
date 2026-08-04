import type { Config } from "../config/load.js"
import type { Ticket } from "../domain/types.js"
import type { JiraClient, JiraComment } from "../jira/client.js"
import {
  getLastCommentId,
  isIssueSeen,
  loadCursor,
  markIssueSeen,
  saveCursor,
  setLastCommentId,
  type CursorFile,
} from "./cursor.js"
import { loadRun } from "../store/runs.js"
import { handleCommand, type HandlerCtx } from "./handlers.js"
import { isBotMessage, parseCommand } from "./protocol.js"

export interface ServeOpts {
  cfg: Config
  client: JiraClient
  /** inject for tests — default setTimeout */
  sleep?: (ms: number) => Promise<void>
  /** stop after N ticks (tests); omit for forever */
  maxTicks?: number
  log?: (msg: string) => void
  /** abort signal for clean shutdown */
  signal?: AbortSignal
}

/** Human operator (or bot itself in personal mode) may issue rm commands. */
function authorAllowed(cfg: Config, c: JiraComment): boolean {
  if (!c.authorEmail) {
    // Cloud often hides email; issue is already assignee-filtered for the bot
    return true
  }
  const allowed = (cfg.operator_email ?? cfg.email).toLowerCase()
  return c.authorEmail.toLowerCase() === allowed
}

function commentsAfter(comments: JiraComment[], lastId: string | undefined): JiraComment[] {
  if (!lastId) return comments
  const idx = comments.findIndex((c) => c.id === lastId)
  if (idx < 0) return comments
  return comments.slice(idx + 1)
}

function preview(body: string, n = 60): string {
  const one = body.replace(/\s+/g, " ").trim()
  return one.length <= n ? one : `${one.slice(0, n)}…`
}

/** One poll tick: sync issues, process new commands. */
export async function pollOnce(ctx: HandlerCtx, signal?: AbortSignal): Promise<void> {
  const { cfg, client } = ctx
  const log = ctx.log ?? console.log
  let cursor = loadCursor()
  const tickets = await client.myOpenIssues(cfg.project)
  log(`poll: ${tickets.length} open issue(s)`)

  for (const ticket of tickets) {
    if (signal?.aborted) return
    cursor = await processTicket(ctx, ticket, cursor)
    if (cfg.auto_plan_on_assign) {
      await maybeAutoPlan(ctx, ticket)
    }
  }
  saveCursor(cursor)
}

/** First time an assigned issue has no run yet → draft plan (human still approves). */
async function maybeAutoPlan(ctx: HandlerCtx, ticket: Ticket): Promise<void> {
  const log = ctx.log ?? console.log
  if (loadRun(ticket.key)) return
  log(`${ticket.key}: assigned to bot — auto plan`)
  try {
    await handleCommand(ctx, ticket, "plan")
  } catch (e) {
    log(`${ticket.key}: auto plan failed: ${e instanceof Error ? e.message : e}`)
  }
}

async function processTicket(
  ctx: HandlerCtx,
  ticket: Ticket,
  cursor: CursorFile,
): Promise<CursorFile> {
  const { cfg, client } = ctx
  const log = ctx.log ?? console.log
  const comments = await client.listComments(ticket.key)

  // First time we see this issue: skip history so old `rm plan`s do not fire.
  // Empty issues are marked seen with no lastId — the first future comment IS processed.
  if (!isIssueSeen(cursor, ticket.key)) {
    let next = markIssueSeen(cursor, ticket.key)
    if (comments.length > 0) {
      const newest = comments[comments.length - 1]!
      next = setLastCommentId(next, ticket.key, newest.id)
      saveCursor(next)
      log(
        `${ticket.key}: watching (skip ${comments.length} old comment(s); post a NEW \`rm plan\` now)`,
      )
      // If the newest comment is already a command (user typed then started serve), run it once.
      if (!isBotMessage(newest.body) && authorAllowed(cfg, newest)) {
        const cmd = parseCommand(newest.body)
        if (cmd) {
          log(`${ticket.key}: newest comment is \`${cmd}\` — running it`)
          try {
            await handleCommand(ctx, ticket, cmd)
          } catch (e) {
            log(`${ticket.key}: handler error: ${e instanceof Error ? e.message : e}`)
          }
        }
      }
      return next
    }
    saveCursor(next)
    log(`${ticket.key}: watching (no comments yet — post \`rm plan\`)`)
    return next
  }

  const lastId = getLastCommentId(cursor, ticket.key)
  const fresh = commentsAfter(comments, lastId)
  if (fresh.length === 0) return cursor

  let next = cursor
  for (const c of fresh) {
    next = setLastCommentId(next, ticket.key, c.id)
    saveCursor(next)

    const who = c.authorEmail ?? c.authorDisplayName ?? "?"
    if (isBotMessage(c.body)) {
      log(`${ticket.key}: comment ${c.id} bot-echo (skip)`)
      continue
    }
    if (!authorAllowed(cfg, c)) {
      log(`${ticket.key}: skip comment ${c.id} (author ${who} not operator ${cfg.email})`)
      continue
    }
    const cmd = parseCommand(c.body)
    if (!cmd) {
      log(`${ticket.key}: comment ${c.id} from ${who}: "${preview(c.body)}" — no command`)
      continue
    }
    log(`${ticket.key}: comment ${c.id} → ${cmd}`)
    try {
      await handleCommand(ctx, ticket, cmd)
    } catch (e) {
      log(`${ticket.key}: handler error: ${e instanceof Error ? e.message : e}`)
      try {
        await client.addComment(
          ticket.key,
          `[replaceme] error handling \`${cmd}\`: ${e instanceof Error ? e.message : e}`,
        )
      } catch {
        // ignore secondary failure
      }
    }
  }
  return next
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Long-running poll loop. */
export async function serve(opts: ServeOpts): Promise<void> {
  const { cfg, client, maxTicks, signal } = opts
  const sleep = opts.sleep ?? defaultSleep
  const log = opts.log ?? console.log
  const ctx: HandlerCtx = { cfg, client, log }
  const interval = cfg.poll_interval_sec * 1000
  log(`serve: polling ${cfg.site} project=${cfg.project} every ${cfg.poll_interval_sec}s`)
  log(`serve: comment commands — rm plan | rm approve | rm reject | rm status | rm resume | rm stop`)

  let ticks = 0
  while (!signal?.aborted) {
    try {
      await pollOnce(ctx, signal)
    } catch (e) {
      log(`poll error: ${e instanceof Error ? e.message : e}`)
    }
    ticks++
    if (maxTicks !== undefined && ticks >= maxTicks) return
    if (signal?.aborted) return
    await sleep(interval)
  }
}
