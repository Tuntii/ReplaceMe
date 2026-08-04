import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Config } from "../config/load.js"
import type { Ticket } from "../domain/types.js"
import { bodyToText } from "../jira/adf.js"
import { loadRun } from "../store/runs.js"
import { getLastCommentId, isIssueSeen, loadCursor } from "./cursor.js"
import type { HandlerCtx } from "./handlers.js"
import { pollOnce } from "./serve.js"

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
  base_branch: "main",
  opencode_bin: "opencode",
  poll_interval_sec: 1,
  plan_ai: false,
  auto_plan_on_assign: false,
  run_tests: true,
  auto_review: true,
  identity: { display_name: "ReplaceMe", mode: "bot" },
  github: { auth: "app", app_id: "1", installation_id: "2" },
  jira: { auth: "token" },
  status: { in_review: "In Review" },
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

describe("pollOnce", () => {
  it("first sight with history: marks seen, skips old, but runs newest if command", async () => {
    const posted: string[] = []
    const ctx: HandlerCtx = {
      cfg,
      client: {
        myOpenIssues: vi.fn(async () => [ticket]),
        getIssue: vi.fn(async () => ticket),
        listComments: vi.fn(async () => [
          {
            id: "10",
            body: "old chatter",
            created: "2026-01-01T00:00:00.000Z",
            authorEmail: "me@x.com",
          },
          {
            id: "11",
            body: "rm plan",
            created: "2026-01-01T00:01:00.000Z",
            authorEmail: "me@x.com",
          },
        ]),
        addComment: vi.fn(async (_k, text) => {
          posted.push(text)
        }),
        transitionTo: vi.fn(async () => {}),
      },
      log: () => {},
    }
    await pollOnce(ctx)
    expect(isIssueSeen(loadCursor(), "AB-1")).toBe(true)
    expect(getLastCommentId(loadCursor(), "AB-1")).toBe("11")
    // newest was rm plan → should run
    expect(loadRun("AB-1")?.state).toBe("awaiting_approval")
    expect(postedText(posted).some((p) => p.includes("plan ready") || p.includes("rm approve"))).toBe(true)
  })

  it("empty issue then first rm plan is processed (not seed-skipped)", async () => {
    const posted: string[] = []
    let comments: Array<{
      id: string
      body: string
      created: string
      authorEmail: string
    }> = []
    const ctx: HandlerCtx = {
      cfg,
      client: {
        myOpenIssues: vi.fn(async () => [ticket]),
        getIssue: vi.fn(async () => ticket),
        listComments: vi.fn(async () => comments),
        addComment: vi.fn(async (_k, text) => {
          posted.push(text)
        }),
        transitionTo: vi.fn(async () => {}),
      },
      log: () => {},
    }
    await pollOnce(ctx) // first sight, empty
    expect(isIssueSeen(loadCursor(), "AB-1")).toBe(true)
    expect(getLastCommentId(loadCursor(), "AB-1")).toBeUndefined()

    comments = [
      {
        id: "20",
        body: "rm plan",
        created: "2026-01-01T00:02:00.000Z",
        authorEmail: "me@x.com",
      },
    ]
    await pollOnce(ctx)
    expect(loadRun("AB-1")?.state).toBe("awaiting_approval")
    expect(postedText(posted).some((p) => p.includes("rm approve"))).toBe(true)
  })

  it("runs rm plan on a new comment after first sight with non-command history", async () => {
    const posted: string[] = []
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
      client: {
        myOpenIssues: vi.fn(async () => [ticket]),
        getIssue: vi.fn(async () => ticket),
        listComments: vi.fn(async () => comments),
        addComment: vi.fn(async (_k, text) => {
          posted.push(text)
        }),
        transitionTo: vi.fn(async () => {}),
      },
      log: () => {},
    }
    await pollOnce(ctx) // first sight — newest is chatter, no command
    expect(loadRun("AB-1")).toBeUndefined()

    comments = [
      ...comments,
      {
        id: "11",
        body: "rm plan",
        created: "2026-01-01T00:01:00.000Z",
        authorEmail: "me@x.com",
      },
    ]
    await pollOnce(ctx)
    expect(loadRun("AB-1")?.state).toBe("awaiting_approval")
    expect(postedText(posted).some((p) => p.includes("rm approve"))).toBe(true)
  })
})
