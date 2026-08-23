import fs from "node:fs"
import path from "node:path"
import { patchConfig, tryLoadConfig, type Config } from "../config/load.js"
import { TERMINAL_STATES, newRun, type Run, type Ticket } from "../domain/types.js"
import { IllegalTransition, transition } from "../fsm/machine.js"
import {
  discoverReposForTicket,
  managedPathsFor,
  preparePlanRepos,
  prepareRunRepos,
} from "../git/prepare-run.js"
import { ensureWorktree, hasNewCommits } from "../git/worktree.js"
import { createGithubVcs } from "../github/vcs.js"
import type { CommentBody, JiraClient } from "../jira/client.js"
import { enrichIssueAfterPlan, type EnrichResult } from "../jira/enrich.js"
import { inRepoPlanPath } from "../plan/in-repo.js"
import { generatePlan } from "../plan/generate.js"
import { draftPrReview } from "../review/draft.js"
import { acquireLock, releaseLock, WipError } from "../store/lock.js"
import { loadRun, logsDir, saveRun } from "../store/runs.js"
import { runOpencode } from "../worker/opencode.js"
import { runProjectTests } from "../worker/test-runner.js"
import { orchestrate, type RunDeps } from "../cli/orchestrate.js"
import {
  formatConfigAdf,
  formatDoneAdf,
  formatErrorAdf,
  formatHelpAdf,
  formatPlanAdf,
  formatPlanReadyAdf,
  formatProgressAdf,
  formatPrOpenedAdf,
  formatSimpleAdf,
  formatStatusAdf,
} from "./format.js"
import type { ParsedCommand } from "./protocol.js"

export interface HandlerCtx {
  cfg: Config
  client: JiraClient
  /** optional override for tests */
  log?: (msg: string) => void
  /**
   * When set (user just posted `rpm …`), all bot replies parent under that
   * comment so the issue feed stays a thread instead of comment hell.
   */
  replyToCommentId?: string
}

function log(ctx: HandlerCtx, msg: string): void {
  ;(ctx.log ?? console.log)(msg)
}

function ensureRun(ticket: Ticket): Run {
  const existing = loadRun(ticket.key)
  if (existing) {
    const refreshed = { ...existing, ticket }
    saveRun(refreshed)
    return refreshed
  }
  const run = newRun(ticket)
  saveRun(run)
  return run
}

function buildDeps(ctx: HandlerCtx): RunDeps {
  const { cfg, client } = ctx
  const name = cfg.identity.display_name
  const vcs = createGithubVcs(cfg)
  return {
    ensureWorktree: (repo, key, base) => ensureWorktree(repo, key, base),
    runWorker: (dir, r) => {
      const repoList =
        r.repos?.map((x) => x.github_repo).filter(Boolean).join(", ") ||
        r.ticket.repos?.join(", ") ||
        "(single workspace)"
      return runOpencode(
        cfg.opencode_bin,
        dir,
        `Implement Jira ticket ${r.key}: ${r.ticket.summary}.
Repos in this workspace: ${repoList}
(If multiple subdirectories exist, each is a separate git repo — commit in every repo you change.)
Follow the approved plan at ${r.planPath} and the in-repo copy docs/plans/${r.key}.md (already committed on this branch — keep it; update it only if the work forces a plan change).
Include tests if the project supports them.
Language: match the plan/ticket for any user-facing copy; keep code comments in the repo's existing language.
Commits: include the Jira key in every commit message so Jira Development links (smart-commit), e.g. "${r.key} fix login redirect" or "${r.key}: add landing hero". Prefer clear, atomic commits.
Do not push, do not merge.`,
        path.join(logsDir(), `${r.key}-run.log`),
        { model: cfg.opencode_model },
      )
    },
    runTests: (dir) => runProjectTests(dir),
    hasNewCommits,
    push: (dir) => vcs.push(dir),
    prView: (dir) => vcs.prView(dir),
    prCreate: (dir, title, body) => vcs.prCreate(dir, title, body),
    prChecks: (dir) => vcs.prChecks(dir),
    draftReview: (r) => draftPrReview(r, { displayName: name }),
    prReview: (dir, body, event) => vcs.prReview(dir, body, event),
    jiraComment: async (k, text) => {
      const parent = ctx.replyToCommentId ? { parentId: ctx.replyToCommentId } : undefined
      if (/^PR:\s*https?:\/\//i.test(text.trim())) {
        const url = text.replace(/^PR:\s*/i, "").trim()
        await client.addComment(k, formatPrOpenedAdf(url), parent)
      } else if (text.includes("[replaceme]")) {
        await client.addComment(
          k,
          formatSimpleAdf("success", "ready for human", text.replace(/^\[replaceme\]\s*/, "")),
          parent,
        )
      } else {
        await client.addComment(k, formatSimpleAdf("info", "update", text), parent)
      }
    },
    jiraTransition: (k, status) => client.transitionTo(k, status),
    save: saveRun,
    log: (msg) => log(ctx, msg),
  }
}

async function reply(ctx: HandlerCtx, key: string, body: CommentBody): Promise<void> {
  await ctx.client.addComment(
    key,
    body,
    ctx.replyToCommentId ? { parentId: ctx.replyToCommentId } : undefined,
  )
}

async function handlePlan(ctx: HandlerCtx, ticket: Ticket): Promise<void> {
  // Fresh issue snapshot (full description as text, type, priority)
  let fresh = ticket
  try {
    fresh = await ctx.client.getIssue(ticket.key)
    fresh = { ...fresh, order: ticket.order }
  } catch (e) {
    log(ctx, `${ticket.key}: getIssue failed, using poll snapshot: ${e instanceof Error ? e.message : e}`)
  }

  let run = ensureRun(fresh)

  if (TERMINAL_STATES.includes(run.state)) {
    run = newRun(fresh)
    saveRun(run)
  }

  if (run.state === "awaiting_approval" || run.state === "failed" || run.state === "approved") {
    run = newRun(fresh)
    saveRun(run)
  } else {
    // keep FSM, refresh ticket fields
    run = { ...run, ticket: fresh }
    saveRun(run)
  }

  try {
    run = transition(run, "plan")
    saveRun(run)

    const prepared = await preparePlanRepos(ctx.cfg, ctx.client, fresh, {
      log: (m) => log(ctx, m),
    })
    fresh = prepared.ticket
    run = {
      ...run,
      ticket: fresh,
      repos: managedPathsFor(prepared.repos),
    }
    saveRun(run)

    const planPath = await generatePlan(run, ctx.cfg, { ai: ctx.cfg.plan_ai })
    run = { ...transition(run, "plan_ready"), planPath }
    saveRun(run)
    const body = fs.readFileSync(planPath, "utf8")

    // Board hygiene: labels, due date, description digest, subtasks
    let enrich: EnrichResult | undefined
    try {
      enrich = await enrichIssueAfterPlan(ctx.client, fresh, body)
      if (enrich.labelsAdded.length || enrich.dueDateSet || enrich.subtasksCreated.length) {
        log(
          ctx,
          `${fresh.key}: jira enrich labels=${enrich.labelsAdded.join(",") || "-"} due=${enrich.dueDateSet ?? "-"} subtasks=${enrich.subtasksCreated.join(",") || "-"}`,
        )
      }
      for (const e of enrich.errors) log(ctx, `${fresh.key}: enrich warn: ${e}`)
      // refresh ticket meta for the plan comment
      try {
        const again = await ctx.client.getIssue(fresh.key)
        fresh = { ...again, order: fresh.order, repos: fresh.repos }
        run = { ...run, ticket: fresh }
        saveRun(run)
      } catch {
        /* keep snapshot */
      }
    } catch (e) {
      log(ctx, `${fresh.key}: enrich skipped: ${e instanceof Error ? e.message : e}`)
    }

    // The spec belongs on the card, not in a wall of comment. Only fall back to
    // the full plan comment when enrichment could not put it there.
    const subtasks = enrich?.subtasksCreated ?? []
    const specOnCard = Boolean(enrich?.descriptionUpdated) || subtasks.length > 0
    await reply(
      ctx,
      fresh.key,
      specOnCard
        ? formatPlanReadyAdf({
            descriptionUpdated: Boolean(enrich?.descriptionUpdated),
            subtasks,
            inProgressStatus: ctx.cfg.status.in_progress,
            planPath: inRepoPlanPath(fresh.key),
          })
        : formatPlanAdf(fresh, body),
    )
    log(
      ctx,
      `${fresh.key}: plan posted · repos=${prepared.repos.join(",") || "legacy"} (${fresh.summary.slice(0, 40)})`,
    )
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e)
    if (run.state === "planning") {
      saveRun(transition(run, "fail", msg))
    }
    await reply(ctx, fresh.key, formatErrorAdf("plan failed", msg, "Fix the issue, then comment rpm plan again."))
  }
}

async function handleApprove(ctx: HandlerCtx, ticket: Ticket): Promise<void> {
  let run = ensureRun(ticket)
  try {
    run = transition(run, "approve")
    saveRun(run)
  } catch (e) {
    if (e instanceof IllegalTransition) {
      await reply(
        ctx,
        ticket.key,
        formatErrorAdf(
          "cannot approve",
          `State is ${run.state}.`,
          "Comment rpm plan first, or rpm status to inspect.",
        ),
      )
      return
    }
    throw e
  }

  let githubRepos = run.repos?.map((r) => r.github_repo).filter(Boolean) ?? run.ticket.repos
  if (!githubRepos?.length) {
    githubRepos = (await discoverReposForTicket(ctx.cfg, ctx.client, ticket, (m) => log(ctx, m)))
      .repos
  }
  run = await prepareRunRepos(ctx.cfg, run, githubRepos, { log: (m) => log(ctx, m) })
  saveRun(run)
  const n = run.repos?.length ?? 1
  await reply(
    ctx,
    ticket.key,
    formatProgressAdf(
      `Approved — implementing ${ticket.key} across ${n} repo(s): ${(run.repos ?? []).map((r) => r.github_repo || "legacy").join(", ")}…`,
    ),
  )
  await runOrchestration(ctx, run)
}

async function handleResume(ctx: HandlerCtx, ticket: Ticket): Promise<void> {
  let run = ensureRun(ticket)
  if (
    !["failed", "pr_open", "reviewing", "reviewed", "approved", "running_worker", "testing", "pushing"].includes(
      run.state,
    )
  ) {
    await reply(
      ctx,
      ticket.key,
      formatSimpleAdf("note", "nothing to resume", `State is ${run.state}.`),
    )
    return
  }
  // re-prepare workspaces if missing (resume after crash)
  if (!run.worktree || !run.repos?.some((r) => r.worktree)) {
    let githubRepos = run.repos?.map((r) => r.github_repo).filter(Boolean) ?? run.ticket.repos
    if (!githubRepos?.length) {
      githubRepos = (
        await discoverReposForTicket(ctx.cfg, ctx.client, ticket, (m) => log(ctx, m))
      ).repos
    }
    run = await prepareRunRepos(ctx.cfg, run, githubRepos ?? [], { log: (m) => log(ctx, m) })
    saveRun(run)
  }
  await reply(ctx, ticket.key, formatProgressAdf(`Resuming ${ticket.key} from ${run.state}…`))
  await runOrchestration(ctx, run)
}

async function runOrchestration(ctx: HandlerCtx, run: Run): Promise<void> {
  try {
    acquireLock(run.key)
  } catch (e) {
    if (e instanceof WipError) {
      await reply(ctx, run.key, formatErrorAdf("WIP limit", e.message))
      return
    }
    throw e
  }

  // Board honesty: the card reads In Progress only once we actually hold the
  // WIP lock, so a queued ticket never sits there looking worked on. Best
  // effort — a workflow with no such transition (or already there) is fine.
  try {
    await ctx.client.transitionTo(run.key, ctx.cfg.status.in_progress)
  } catch (e) {
    log(ctx, `${run.key}: could not move to ${ctx.cfg.status.in_progress}: ${e instanceof Error ? e.message : e}`)
  }

  try {
    const done = await orchestrate(run, ctx.cfg, buildDeps(ctx))
    if (TERMINAL_STATES.includes(done.state)) {
      releaseLock(done.key)
      if (done.state === "jira_updated" && (done.prUrl || done.prUrls?.length)) {
        const urls = done.prUrls?.length ? done.prUrls : done.prUrl ? [done.prUrl] : []
        await reply(
          ctx,
          done.key,
          formatDoneAdf(urls[0] ?? done.prUrl ?? ""),
        )
        if (urls.length > 1) {
          await reply(
            ctx,
            done.key,
            formatSimpleAdf("success", "PRs", urls.map((u, i) => `${i + 1}. ${u}`).join("\n")),
          )
        }
      }
    } else {
      await reply(
        ctx,
        done.key,
        formatErrorAdf(
          `stopped (${done.state})`,
          done.error ?? "See local logs.",
          "Comment rpm resume to continue, or rpm stop to cancel.",
        ),
      )
    }
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e)
    await reply(
      ctx,
      run.key,
      formatErrorAdf("run error", msg, "Comment rpm resume or rpm status."),
    )
  }
}

async function handleRejectOrStop(ctx: HandlerCtx, ticket: Ticket): Promise<void> {
  let run = ensureRun(ticket)
  if (run.state === "cancelled" || run.state === "jira_updated") {
    await reply(ctx, ticket.key, formatSimpleAdf("note", "already finished", `State is ${run.state}.`))
    return
  }

  try {
    run = transition(run, "reject")
    saveRun(run)
    releaseLock(run.key)
    await reply(ctx, ticket.key, formatSimpleAdf("warning", "cancelled", `${ticket.key} cancelled.`))
  } catch (e) {
    if (e instanceof IllegalTransition) {
      await reply(
        ctx,
        ticket.key,
        formatErrorAdf(
          "cannot stop",
          `Worker may still be running (state ${run.state}).`,
          "Wait for it to finish, or kill the serve process.",
        ),
      )
      return
    }
    await reply(
      ctx,
      ticket.key,
      formatErrorAdf("stop failed", String(e instanceof Error ? e.message : e)),
    )
  }
}

async function handleStatus(ctx: HandlerCtx, ticket: Ticket): Promise<void> {
  const run = ensureRun(ticket)
  await reply(
    ctx,
    ticket.key,
    formatStatusAdf(ticket.key, run.state, {
      prUrl: run.prUrl,
      planPath: run.planPath,
      error: run.error,
    }),
  )
}

function parseBool(raw: string): boolean | undefined {
  const v = raw.trim().toLowerCase()
  if (["on", "true", "yes", "1", "enable", "enabled"].includes(v)) return true
  if (["off", "false", "no", "0", "disable", "disabled"].includes(v)) return false
  return undefined
}

/**
 * `rpm config` — show or set runtime knobs (model, plan_ai, …).
 * Writes ~/.replaceme/config.toml; serve reloads cfg on each command.
 */
async function handleConfig(ctx: HandlerCtx, ticket: Ticket, rest: string): Promise<void> {
  const parts = rest.split(/\s+/).filter(Boolean)
  if (parts.length === 0 || parts[0] === "show" || parts[0] === "list") {
    const live = tryLoadConfig() ?? ctx.cfg
    ctx.cfg = live
    await reply(ctx, ticket.key, formatConfigAdf(live))
    return
  }

  const key = parts[0]!.toLowerCase().replace(/-/g, "_")
  const value = parts.slice(1).join(" ").trim()

  try {
    if (key === "model" || key === "opencode_model") {
      if (!value || value === "clear" || value === "default" || value === "none") {
        ctx.cfg = patchConfig({ opencode_model: null })
        await reply(
          ctx,
          ticket.key,
          formatSimpleAdf("success", "config", "model cleared — using OpenCode default"),
        )
        return
      }
      ctx.cfg = patchConfig({ opencode_model: value })
      await reply(ctx, ticket.key, formatSimpleAdf("success", "config", `model → ${value}`))
      return
    }

    if (key === "plan_ai") {
      const b = parseBool(value)
      if (b === undefined) {
        await reply(
          ctx,
          ticket.key,
          formatErrorAdf("config", "usage: rpm config plan_ai on|off"),
        )
        return
      }
      ctx.cfg = patchConfig({ plan_ai: b })
      await reply(ctx, ticket.key, formatSimpleAdf("success", "config", `plan_ai → ${b ? "on" : "off"}`))
      return
    }

    if (key === "auto_plan" || key === "auto_plan_on_assign") {
      const b = parseBool(value)
      if (b === undefined) {
        await reply(
          ctx,
          ticket.key,
          formatErrorAdf("config", "usage: rpm config auto_plan on|off"),
        )
        return
      }
      ctx.cfg = patchConfig({ auto_plan_on_assign: b })
      await reply(
        ctx,
        ticket.key,
        formatSimpleAdf("success", "config", `auto_plan → ${b ? "on" : "off"}`),
      )
      return
    }

    if (key === "tests" || key === "run_tests") {
      const b = parseBool(value)
      if (b === undefined) {
        await reply(ctx, ticket.key, formatErrorAdf("config", "usage: rpm config tests on|off"))
        return
      }
      ctx.cfg = patchConfig({ run_tests: b })
      await reply(ctx, ticket.key, formatSimpleAdf("success", "config", `tests → ${b ? "on" : "off"}`))
      return
    }

    if (key === "review" || key === "auto_review") {
      const b = parseBool(value)
      if (b === undefined) {
        await reply(ctx, ticket.key, formatErrorAdf("config", "usage: rpm config review on|off"))
        return
      }
      ctx.cfg = patchConfig({ auto_review: b })
      await reply(ctx, ticket.key, formatSimpleAdf("success", "config", `review → ${b ? "on" : "off"}`))
      return
    }

    if (key === "poll" || key === "poll_interval_sec") {
      const n = Number.parseInt(value, 10)
      if (!Number.isFinite(n) || n < 5) {
        await reply(
          ctx,
          ticket.key,
          formatErrorAdf("config", "usage: rpm config poll <seconds≥5>"),
        )
        return
      }
      ctx.cfg = patchConfig({ poll_interval_sec: n })
      await reply(ctx, ticket.key, formatSimpleAdf("success", "config", `poll → ${n}s (applies next tick)`))
      return
    }

    await reply(
      ctx,
      ticket.key,
      formatErrorAdf(
        "unknown config key",
        `No key "${key}".`,
        "Try: rpm config · rpm config model · plan_ai · auto_plan · tests · review · poll",
      ),
    )
  } catch (e) {
    await reply(
      ctx,
      ticket.key,
      formatErrorAdf("config failed", String(e instanceof Error ? e.message : e)),
    )
  }
}

/** Dispatch one user command on a ticket. */
export async function handleCommand(
  ctx: HandlerCtx,
  ticket: Ticket,
  cmd: ParsedCommand | string,
): Promise<void> {
  const parsed: ParsedCommand =
    typeof cmd === "string" ? { verb: cmd as ParsedCommand["verb"], rest: "" } : cmd
  log(ctx, `${ticket.key}: command ${parsed.verb}${parsed.rest ? ` ${parsed.rest}` : ""}`)
  switch (parsed.verb) {
    case "plan":
      await handlePlan(ctx, ticket)
      break
    case "approve":
      await handleApprove(ctx, ticket)
      break
    case "resume":
      await handleResume(ctx, ticket)
      break
    case "reject":
    case "stop":
      await handleRejectOrStop(ctx, ticket)
      break
    case "status":
      await handleStatus(ctx, ticket)
      break
    case "config":
      await handleConfig(ctx, ticket, parsed.rest)
      break
    case "help":
      await reply(ctx, ticket.key, formatHelpAdf())
      break
  }
}
