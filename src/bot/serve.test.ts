import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Config } from "../config/load.js"
import { newRun, type Ticket } from "../domain/types.js"
import { bodyToText } from "../jira/adf.js"
import { acquireLock } from "../store/lock.js"
import { loadRun, saveRun } from "../store/runs.js"
import { getLastCommentId, isIssueSeen, loadCursor } from "./cursor.js"
import type { HandlerCtx } from "./handlers.js"
import { maybeStatusApprove, pollOnce } from "./serve.js"

function postedText(posted: unknown[]): string[] {
  return posted.map((p) => (typeof p === "string" ? p : bodyToText(p)))
}

const ticket: Ticket = {
  key: "AB-1",
  summary: "s",
  description: "",
  status: "To Do",
  url: "https://x/browse/AB-1",
  order: 0,
}

const cfg: Config = {
  site: "https://x.atlassian.net",
  email: "bot@x.com",
  operator_email: "me@x.com",
  project: "AB",
  repo: "/tmp/repo",
  github_repos: [],
  base_branch: "main",
  opencode_bin: "opencode",
  poll_interval_sec: 1,
  webhook_port: 0,
  ci_wait_sec: 600,
  plan_ai: false,
  auto_plan_on_assign: false,
  run_tests: true,
  auto_review: true,
  identity: { display_name: "ReplaceMe", mode: "bot" },
  github: { auth: "app", app_id: "1", installation_id: "2" },
  jira: { auth: "token" },
  status: { in_progress: "In Progress", in_review: "In Review", blocked: "Blocked" },
}

let tmp: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-serve-"))
  process.env.REPLACEME_HOME = tmp
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
  delete process.env.REPLACEME_HOME
})

type Posted = { body: unknown; parentId?: string }

function makeClient(opts: {
  listComments: () => Array<{ id: string; body: string; created: string; authorEmail: string }>
  posted: Posted[]
  reactOk?: boolean
}): HandlerCtx["client"] {
  return {
    myOpenIssues: vi.fn(async () => [ticket]),
    getIssue: vi.fn(async () => ticket),
    listComments: vi.fn(async () => opts.listComments()),
    listRemoteLinks: vi.fn(async () => []),
    addComment: vi.fn(async (_k, body, addOpts) => {
      opts.posted.push({ body, parentId: addOpts?.parentId })
    }),
    addReaction: vi.fn(async () => opts.reactOk ?? false),
    transitionTo: vi.fn(async () => {}),
    updateIssue: vi.fn(async () => {}),
    createSubtask: vi.fn(async () => undefined),
  }
}

describe("pollOnce", () => {
  it("first sight with history: marks seen, skips old, but runs newest if command", async () => {
    const posted: Posted[] = []
    const ctx: HandlerCtx = {
      cfg,
      client: makeClient({
        posted,
        listComments: () => [
          {
            id: "10",
            body: "old chatter",
            created: "2026-01-01T00:00:00.000Z",
            authorEmail: "me@x.com",
          },
          {
            id: "11",
            body: "rpm plan",
            created: "2026-01-01T00:01:00.000Z",
            authorEmail: "me@x.com",
          },
        ],
      }),
      log: () => {},
    }
    await pollOnce(ctx)
    expect(isIssueSeen(loadCursor(), "AB-1")).toBe(true)
    expect(getLastCommentId(loadCursor(), "AB-1")).toBe("11")
    // newest was rpm plan → should run
    expect(loadRun("AB-1")?.state).toBe("awaiting_approval")
    const texts = postedText(posted.map((p) => p.body))
    expect(texts.some((p) => p.includes("plan ready") || p.includes("rpm approve"))).toBe(true)
    // plan reply (and 👀 ack) threaded under command comment 11
    expect(posted.every((p) => p.parentId === "11")).toBe(true)
    expect(ctx.client.addReaction).toHaveBeenCalledWith("AB-1", "11", "1f440")
  })

  it("empty issue then first rpm plan is processed (not seed-skipped)", async () => {
    const posted: Posted[] = []
    let comments: Array<{
      id: string
      body: string
      created: string
      authorEmail: string
    }> = []
    const ctx: HandlerCtx = {
      cfg,
      client: makeClient({
        posted,
        listComments: () => comments,
      }),
      log: () => {},
    }
    await pollOnce(ctx) // first sight, empty
    expect(isIssueSeen(loadCursor(), "AB-1")).toBe(true)
    expect(getLastCommentId(loadCursor(), "AB-1")).toBeUndefined()

    comments = [
      {
        id: "20",
        body: "rpm plan",
        created: "2026-01-01T00:02:00.000Z",
        authorEmail: "me@x.com",
      },
    ]
    await pollOnce(ctx)
    expect(loadRun("AB-1")?.state).toBe("awaiting_approval")
    expect(postedText(posted.map((p) => p.body)).some((p) => p.includes("rpm approve"))).toBe(true)
    expect(posted.every((p) => p.parentId === "20")).toBe(true)
  })

  it("runs rpm plan on a new comment after first sight with non-command history", async () => {
    const posted: Posted[] = []
    let comments = [
      {
        id: "10",
        body: "old chatter",
        created: "2026-01-01T00:00:00.000Z",
        authorEmail: "me@x.com",
      },
    ]
    const ctx: HandlerCtx = {
      cfg,
      client: makeClient({
        posted,
        listComments: () => comments,
      }),
      log: () => {},
    }
    await pollOnce(ctx) // first sight — newest is chatter, no command
    expect(loadRun("AB-1")).toBeUndefined()

    comments = [
      ...comments,
      {
        id: "11",
        body: "rpm plan",
        created: "2026-01-01T00:01:00.000Z",
        authorEmail: "me@x.com",
      },
    ]
    await pollOnce(ctx)
    expect(loadRun("AB-1")?.state).toBe("awaiting_approval")
    expect(postedText(posted.map((p) => p.body)).some((p) => p.includes("rpm approve"))).toBe(true)
    // 👀 fallback + plan both under comment 11
    expect(posted.some((p) => p.body === "👀" && p.parentId === "11")).toBe(true)
    expect(posted.filter((p) => p.parentId === "11").length).toBeGreaterThanOrEqual(2)
  })

  it("uses native 👀 reaction when available and skips text fallback", async () => {
    const posted: Posted[] = []
    let comments = [
      {
        id: "10",
        body: "noise",
        created: "2026-01-01T00:00:00.000Z",
        authorEmail: "me@x.com",
      },
    ]
    const ctx: HandlerCtx = {
      cfg,
      client: makeClient({
        posted,
        reactOk: true,
        listComments: () => comments,
      }),
      log: () => {},
    }
    await pollOnce(ctx)
    comments = [
      ...comments,
      {
        id: "12",
        body: "rpm status",
        created: "2026-01-01T00:03:00.000Z",
        authorEmail: "me@x.com",
      },
    ]
    await pollOnce(ctx)
    expect(ctx.client.addReaction).toHaveBeenCalledWith("AB-1", "12", "1f440")
    expect(posted.some((p) => p.body === "👀")).toBe(false)
    expect(posted.every((p) => p.parentId === "12")).toBe(true)
  })
})

describe("maybeStatusApprove", () => {
  function ctxWithLog(logs: string[]): HandlerCtx {
    return {
      cfg,
      client: makeClient({ listComments: () => [], posted: [] }),
      log: (m) => logs.push(m),
    }
  }

  it("ignores a ticket with no awaiting_approval run", async () => {
    const logs: string[] = []
    await maybeStatusApprove(ctxWithLog(logs), { ...ticket, status: "In Progress" })
    expect(logs).toEqual([])
  })

  it("ignores a status that is not the configured in-progress one", async () => {
    saveRun({ ...newRun(ticket), state: "awaiting_approval" })
    const logs: string[] = []
    await maybeStatusApprove(ctxWithLog(logs), { ...ticket, status: "To Do" })
    expect(logs).toEqual([])
  })

  it("stays quiet while another ticket holds the WIP lock", async () => {
    saveRun({ ...newRun(ticket), state: "awaiting_approval" })
    acquireLock("AB-9")
    const logs: string[] = []
    await maybeStatusApprove(ctxWithLog(logs), { ...ticket, status: "In Progress" })
    expect(logs.some((l) => l.includes("holds WIP"))).toBe(true)
    expect(logs.some((l) => l.includes("treating as approve"))).toBe(false)
  })

  it("treats the in-progress status as approve, case-insensitively", async () => {
    saveRun({ ...newRun(ticket), state: "awaiting_approval" })
    const logs: string[] = []
    await maybeStatusApprove(ctxWithLog(logs), { ...ticket, status: "in progress" })
    expect(logs.some((l) => l.includes("treating as approve"))).toBe(true)
  })
})
