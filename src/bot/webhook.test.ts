import crypto from "node:crypto"
import { EventEmitter } from "node:events"
import { describe, expect, it, vi } from "vitest"
import { createWebhookHandler } from "./webhook.js"

const SECRET = "shh"

function sign(body: string): string {
  return `sha256=${crypto.createHmac("sha256", SECRET).update(body).digest("hex")}`
}

/** Minimal fake IncomingMessage: an EventEmitter with method/url/headers. */
class FakeReq extends EventEmitter {
  method: string
  url: string
  headers: Record<string, string>

  constructor(method: string, url: string, headers: Record<string, string> = {}) {
    super()
    this.method = method
    this.url = url
    this.headers = headers
  }

  send(body: string): void {
    this.emit("data", Buffer.from(body))
    this.emit("end")
  }

  destroy = vi.fn()
}

/** Minimal fake ServerResponse: records statusCode and end() calls. */
class FakeRes {
  statusCode = 0
  ended = false
  writeHead(code: number): void {
    this.statusCode = code
  }
  end(): void {
    this.ended = true
  }
}

function issuePayload(event: string, key = "AB-1"): string {
  return JSON.stringify({ webhookEvent: event, issue: { key } })
}

describe("createWebhookHandler", () => {
  it("valid signature + jira:issue_updated → 202 and poke called with the key", async () => {
    const poke = vi.fn().mockResolvedValue(undefined)
    const handler = createWebhookHandler(SECRET, { poke })
    const body = issuePayload("jira:issue_updated")
    const req = new FakeReq("POST", "/jira", { "x-hub-signature": sign(body) })
    const res = new FakeRes()

    handler(req as never, res as never)
    req.send(body)
    await new Promise((r) => setImmediate(r))

    expect(res.statusCode).toBe(202)
    expect(poke).toHaveBeenCalledWith("AB-1")
  })

  it("wrong signature → 401, poke not called", async () => {
    const poke = vi.fn().mockResolvedValue(undefined)
    const handler = createWebhookHandler(SECRET, { poke })
    const body = issuePayload("jira:issue_updated")
    const req = new FakeReq("POST", "/jira", { "x-hub-signature": sign("not-the-body") })
    const res = new FakeRes()

    handler(req as never, res as never)
    req.send(body)
    await new Promise((r) => setImmediate(r))

    expect(res.statusCode).toBe(401)
    expect(poke).not.toHaveBeenCalled()
  })

  it("missing X-Hub-Signature → 401, poke not called", async () => {
    const poke = vi.fn().mockResolvedValue(undefined)
    const handler = createWebhookHandler(SECRET, { poke })
    const body = issuePayload("jira:issue_updated")
    const req = new FakeReq("POST", "/jira")
    const res = new FakeRes()

    handler(req as never, res as never)
    req.send(body)
    await new Promise((r) => setImmediate(r))

    expect(res.statusCode).toBe(401)
    expect(poke).not.toHaveBeenCalled()
  })

  it("unrelated webhookEvent with a valid signature → 204, poke not called", async () => {
    const poke = vi.fn().mockResolvedValue(undefined)
    const handler = createWebhookHandler(SECRET, { poke })
    const body = issuePayload("jira:issue_deleted")
    const req = new FakeReq("POST", "/jira", { "x-hub-signature": sign(body) })
    const res = new FakeRes()

    handler(req as never, res as never)
    req.send(body)
    await new Promise((r) => setImmediate(r))

    expect(res.statusCode).toBe(204)
    expect(poke).not.toHaveBeenCalled()
  })

  it("GET /jira → 405", () => {
    const poke = vi.fn().mockResolvedValue(undefined)
    const handler = createWebhookHandler(SECRET, { poke })
    const req = new FakeReq("GET", "/jira")
    const res = new FakeRes()

    handler(req as never, res as never)

    expect(res.statusCode).toBe(405)
    expect(poke).not.toHaveBeenCalled()
  })

  it("POST /other → 404", () => {
    const poke = vi.fn().mockResolvedValue(undefined)
    const handler = createWebhookHandler(SECRET, { poke })
    const req = new FakeReq("POST", "/other")
    const res = new FakeRes()

    handler(req as never, res as never)

    expect(res.statusCode).toBe(404)
    expect(poke).not.toHaveBeenCalled()
  })
})
