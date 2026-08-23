import { tryLoadConfig, type Config } from "../config/load.js"
import type { Ticket } from "../domain/types.js"
import { EYES_EMOJI_ID, type JiraClient, type JiraComment } from "../jira/client.js"
import {
  getLastCommentId,
  isIssueSeen,
  loadCursor,
  markIssueSeen,
  saveCursor,
  setLastCommentId,
  type CursorFile,
} from "./cursor.js"
import { lockHolder } from "../store/lock.js"
import { loadRun } from "../store/runs.js"
import { handleCommand, type HandlerCtx } from "./handlers.js"
import { isBotMessage, parseCommand, type ParsedCommand } from "./protocol.js"
import { startWebhook } from "./webhook.js"

/**
 * Ack a user command immediately: try native 👀 reaction; if the reaction API
 * is unavailable (common with API tokens), post a minimal threaded "👀" so the
 * human still sees we heard them before the real reply arrives.
 */
async function acknowledgeCommand(
  ctx: HandlerCtx,
  issueKey: string,
  commentId: string,
): Promise<void> {
  const log = ctx.log ?? console.log
  let reacted = false
  try {
    reacted = await ctx.client.addReaction(issueKey, commentId, EYES_EMOJI_ID)
  } catch (e) {
    log(`${issueKey}: reaction failed: ${e instanceof Error ? e.message : e}`)
  }
  if (reacted) {
    log(`${issueKey}: 👀 on comment ${commentId}`)
    return
  }
  // Fallback: one-char threaded reply (not a top-level spam comment)
  try {
    await ctx.client.addComment(issueKey, "👀", { parentId: commentId })
    log(`${issueKey}: 👀 reply on comment ${commentId} (reaction API unavailable)`)
  } catch (e) {
    log(`${issueKey}: 👀 ack failed: ${e instanceof Error ? e.message : e}`)
  }
}

/** Fresh config each command so `rpm config` takes effect immediately. */
function withLiveConfig(ctx: HandlerCtx, replyToCommentId?: string): HandlerCtx {
  const live = tryLoadConfig()
  return {
    ...ctx,
    cfg: live ?? ctx.cfg,
    replyToCommentId,
  }
}

/** Run a command with replies threaded under the user's comment. */
async function runCommand(
  ctx: HandlerCtx,
  ticket: Ticket,
  cmd: ParsedCommand | string,
  replyToCommentId?: string,
): Promise<void> {
  const threaded = withLiveConfig(ctx, replyToCommentId)
  if (replyToCommentId) {
    await acknowledgeCommand(threaded, ticket.key, replyToCommentId)
  }
  await handleCommand(threaded, ticket, cmd)
}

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

/** Human operator (or bot itself in personal mode) may issue rpm commands. */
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

// Serializes poll ticks and webhook pokes so they never interleave — both
// mutate the cursor file and run state.
let queue: Promise<unknown> = Promise.resolve()
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn)
  queue = next.catch(() => {})
  return next
}

/** Per-ticket work: process new commands, then auto-plan/auto-approve. */
async function handleTicket(
  ctx: HandlerCtx,
  ticket: Ticket,
  cursor: CursorFile,
): Promise<CursorFile> {
  const next = await processTicket(ctx, ticket, cursor)
  if (ctx.cfg.auto_plan_on_assign) {
    await maybeAutoPlan(ctx, ticket)
  }
  await maybeStatusApprove(ctx, ticket)
  return next
}

/** One poll tick: sync issues, process new commands. */
export async function pollOnce(ctx: HandlerCtx, signal?: AbortSignal): Promise<void> {
  return serialize(async () => {
    const { cfg, client } = ctx
    const log = ctx.log ?? console.log
    let cursor = loadCursor()
    const tickets = await client.myOpenIssues(cfg.project)
    log(`poll: ${tickets.length} open issue(s)`)

    for (const ticket of tickets) {
      if (signal?.aborted) return
      cursor = await handleTicket(ctx, ticket, cursor)
    }
    saveCursor(cursor)
  })
}

/** Webhook-triggered poke: fetch one issue and run the same per-ticket work as a poll tick. Never rejects. */
export async function pokeIssue(ctx: HandlerCtx, key: string): Promise<void> {
  const log = ctx.log ?? console.log
  return serialize(async () => {
    try {
      const ticket = await ctx.client.getIssue(key)
      const cursor = await handleTicket(ctx, ticket, loadCursor())
      saveCursor(cursor)
    } catch (e) {
      log(`webhook: ${key}: poke failed: ${e instanceof Error ? e.message : e}`)
    }
  })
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

/**
 * Moving the card to the configured in-progress status IS the approval, so a
 * human never has to learn `rpm approve`. Gated on `awaiting_approval`, which
 * makes it idempotent: once approve lands, the state moves on and later polls
 * see the same status without re-firing.
 */
export async function maybeStatusApprove(ctx: HandlerCtx, ticket: Ticket): Promise<void> {
  const log = ctx.log ?? console.log
  if (loadRun(ticket.key)?.state !== "awaiting_approval") return
  if (!sameStatus(ticket.status, ctx.cfg.status.in_progress)) return
  // The status sticks, so without this every poll would re-fire and answer with
  // another "WIP limit" comment. Stay quiet until the lock frees up.
  const holder = lockHolder()
  if (holder && holder !== ticket.key) {
    log(`${ticket.key}: in progress on the board but ${holder} holds WIP — waiting`)
    return
  }
  log(`${ticket.key}: status → ${ticket.status} — treating as approve`)
  try {
    await handleCommand(ctx, ticket, "approve")
  } catch (e) {
    log(`${ticket.key}: status approve failed: ${e instanceof Error ? e.message : e}`)
  }
}

function sameStatus(a: string | undefined, b: string): boolean {
  return (a ?? "").trim().toLowerCase() === b.trim().toLowerCase()
}

async function processTicket(
  ctx: HandlerCtx,
  ticket: Ticket,
  cursor: CursorFile,
): Promise<CursorFile> {
  const { cfg, client } = ctx
  const log = ctx.log ?? console.log
  const comments = await client.listComments(ticket.key)

  // First time we see this issue: skip history so old `rpm plan`s do not fire.
  // Empty issues are marked seen with no lastId — the first future comment IS processed.
  if (!isIssueSeen(cursor, ticket.key)) {
    let next = markIssueSeen(cursor, ticket.key)
    if (comments.length > 0) {
      const newest = comments[comments.length - 1]!
      next = setLastCommentId(next, ticket.key, newest.id)
      saveCursor(next)
      log(
        `${ticket.key}: watching (skip ${comments.length} old comment(s); post a NEW \`rpm plan\` now)`,
      )
      // If the newest comment is already a command (user typed then started serve), run it once.
      if (!isBotMessage(newest.body) && authorAllowed(cfg, newest)) {
        const cmd = parseCommand(newest.body)
        if (cmd) {
          log(`${ticket.key}: newest comment is \`rpm ${cmd.verb}\` — running it`)
          try {
            await runCommand(ctx, ticket, cmd, newest.id)
          } catch (e) {
            log(`${ticket.key}: handler error: ${e instanceof Error ? e.message : e}`)
          }
        }
      }
      return next
    }
    saveCursor(next)
    log(`${ticket.key}: watching (no comments yet — post \`rpm plan\`)`)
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
    if (cmd.legacyRm) {
      log(`${ticket.key}: legacy \`rm\` prefix — use \`rpm ${cmd.verb}\` instead`)
    }
    log(`${ticket.key}: comment ${c.id} → rpm ${cmd.verb}${cmd.rest ? ` ${cmd.rest}` : ""}`)
    try {
      await runCommand(ctx, ticket, cmd, c.id)
    } catch (e) {
      log(`${ticket.key}: handler error: ${e instanceof Error ? e.message : e}`)
      try {
        await client.addComment(
          ticket.key,
          `[replaceme] error handling \`rpm ${cmd.verb}\`: ${e instanceof Error ? e.message : e}`,
          { parentId: c.id },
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
  log(
    `serve: commands — rpm plan | approve | reject | status | resume | stop | config | help`,
  )

  let webhookServer: ReturnType<typeof startWebhook> | undefined
  if (cfg.webhook_port > 0) {
    if (!cfg.webhook_secret) {
      log("webhook: webhook_port set but webhook_secret missing — not listening")
    } else {
      webhookServer = startWebhook(ctx, cfg.webhook_port, cfg.webhook_secret, log)
    }
  }
  signal?.addEventListener("abort", () => webhookServer?.close(), { once: true })

  let ticks = 0
  while (!signal?.aborted) {
    // Reload cfg each tick so rpm config poll/model apply without restart
    const live = tryLoadConfig()
    if (live) ctx.cfg = live
    const intervalMs = (ctx.cfg.poll_interval_sec || cfg.poll_interval_sec) * 1000
    try {
      await pollOnce(ctx, signal)
    } catch (e) {
      log(`poll error: ${e instanceof Error ? e.message : e}`)
    }
    ticks++
    if (maxTicks !== undefined && ticks >= maxTicks) {
      webhookServer?.close()
      return
    }
    if (signal?.aborted) return
    await sleep(intervalMs)
  }
  webhookServer?.close()
}
