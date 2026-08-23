import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Config } from "../config/load.js"
import type { Ticket } from "../domain/types.js"
import { loadRun } from "../store/runs.js"
import { bodyToText } from "../jira/adf.js"
import { handleCommand, type HandlerCtx } from "./handlers.js"
import { isBotMessage } from "./protocol.js"

const ticket: Ticket = {
  key: "AB-1",
  summary: "fix login",
  description: "desc",
  status: "To Do",
  url: "https://x.atlassian.net/browse/AB-1",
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
  poll_interval_sec: 15,
  webhook_port: 0,
  ci_wait_sec: 600,
  plan_ai: false,
  auto_plan_on_assign: true,
  run_tests: true,
  auto_review: true,
  identity: { display_name: "ReplaceMe", mode: "bot" },
  github: { auth: "app", app_id: "1", installation_id: "2" },
  jira: { auth: "token" },
  status: { in_progress: "In Progress", in_review: "In Review", blocked: "Blocked" },
}

let tmp: string
const comments: unknown[] = []

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-bot-"))
  process.env.REPLACEME_HOME = tmp
  comments.length = 0
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
  delete process.env.REPLACEME_HOME
  vi.restoreAllMocks()
})

function flatComments(): string[] {
  return comments.map((c) => (typeof c === "string" ? c : bodyToText(c)))
}

function ctx(replyToCommentId?: string): HandlerCtx {
  return {
    cfg,
    client: {
      myOpenIssues: vi.fn(async () => [ticket]),
      getIssue: vi.fn(async () => ticket),
      listComments: vi.fn(async () => []),
      listRemoteLinks: vi.fn(async () => []),
      addComment: vi.fn(async (_k, body) => {
        comments.push(body)
      }),
      addReaction: vi.fn(async () => false),
      transitionTo: vi.fn(async () => {}),
      updateIssue: vi.fn(async () => {}),
      createSubtask: vi.fn(async () => undefined),
    },
    log: () => {},
    replyToCommentId,
  }
}

describe("handleCommand plan", () => {
  it("writes plan and posts a short plan-ready comment once the spec is on the card", async () => {
    await handleCommand(ctx(), ticket, "plan")
    const run = loadRun("AB-1")
    expect(run?.state).toBe("awaiting_approval")
    expect(run?.planPath).toBeTruthy()
    const flat = flatComments()[0]!
    expect(isBotMessage(flat)).toBe(true)
    expect(flat).toContain("rpm approve")
    expect(flat).toContain("Spec is on this card")
    expect(flat).toContain("In Progress")
    expect(flat).toContain("docs/plans/AB-1.md")
    expect(comments[0]).toMatchObject({ type: "doc", version: 1 })
  })

  it("falls back to the full plan comment when the card could not be enriched", async () => {
    const c = ctx()
    c.client.updateIssue = vi.fn(async () => {
      throw new Error("no permission")
    })
    await handleCommand(c, ticket, "plan")
    const flat = flatComments()[0]!
    expect(flat).toContain("fix login")
    expect(flat).not.toContain("Spec is on this card")
  })

  it("threads the plan reply under the user command comment", async () => {
    const c = ctx("999")
    await handleCommand(c, ticket, "plan")
    expect(c.client.addComment).toHaveBeenCalledWith(
      "AB-1",
      expect.objectContaining({ type: "doc" }),
      { parentId: "999" },
    )
  })
})

describe("handleCommand status", () => {
  it("reports state", async () => {
    await handleCommand(ctx(), ticket, "status")
    const flat = flatComments()[0]!
    expect(flat).toContain("synced")
    expect(isBotMessage(flat)).toBe(true)
  })
})

describe("handleCommand reject", () => {
  it("cancels from awaiting_approval", async () => {
    const c = ctx()
    await handleCommand(c, ticket, "plan")
    comments.length = 0
    await handleCommand(c, ticket, "reject")
    expect(loadRun("AB-1")?.state).toBe("cancelled")
    expect(flatComments()[0]).toContain("cancelled")
  })
})

describe("handleCommand config", () => {
  it("shows config snapshot", async () => {
    // seed a config file for patchConfig/show
    const { writeConfig } = await import("../config/load.js")
    writeConfig({
      site: "https://x.atlassian.net",
      email: "bot@x.com",
      project: "AB",
      repo: "/tmp/repo",
      opencode_model: "xai/grok-4.5",
    })
    const c = ctx()
    await handleCommand(c, ticket, { verb: "config", rest: "" })
    const flat = flatComments()[0]!
    expect(flat).toContain("xai/grok-4.5")
    expect(flat).toContain("rpm config model")
  })

  it("sets model via rpm config", async () => {
    const { writeConfig, tryLoadConfig } = await import("../config/load.js")
    writeConfig({
      site: "https://x.atlassian.net",
      email: "bot@x.com",
      project: "AB",
      repo: "/tmp/repo",
    })
    const c = ctx()
    await handleCommand(c, ticket, { verb: "config", rest: "model deepseek/deepseek-chat" })
    expect(tryLoadConfig()?.opencode_model).toBe("deepseek/deepseek-chat")
    expect(flatComments()[0]).toContain("deepseek/deepseek-chat")
  })
})
