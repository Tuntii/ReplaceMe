import crypto from "node:crypto"
import http from "node:http"
import type { HandlerCtx } from "./handlers.js"
import { pokeIssue } from "./serve.js"

const MAX_BODY_BYTES = 1024 * 1024 // 1 MB

const RELEVANT_EVENTS = new Set([
  "jira:issue_created",
  "jira:issue_updated",
  "comment_created",
  "comment_updated",
])

export interface WebhookDeps {
  poke(key: string): Promise<void>
}

function verifySignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!header) return false
  const m = /^sha256=([0-9a-f]+)$/i.exec(header.trim())
  if (!m) return false
  const expected = crypto.createHmac("sha256", secret).update(body).digest()
  let given: Buffer
  try {
    given = Buffer.from(m[1]!, "hex")
  } catch {
    return false
  }
  if (given.length !== expected.length) return false
  return crypto.timingSafeEqual(given, expected)
}

/** Build the request handler in isolation so it can be unit-tested without binding a port. */
export function createWebhookHandler(
  secret: string,
  deps: WebhookDeps,
): (req: http.IncomingMessage, res: http.ServerResponse) => void {
  return (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost")
    if (url.pathname !== "/jira") {
      res.writeHead(404)
      res.end()
      return
    }
    if (req.method !== "POST") {
      res.writeHead(405)
      res.end()
      return
    }

    const chunks: Buffer[] = []
    let total = 0
    let done = false

    req.on("data", (chunk: Buffer) => {
      if (done) return
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        done = true
        res.writeHead(413)
        res.end()
        req.destroy()
        return
      }
      chunks.push(chunk)
    })

    req.on("end", () => {
      if (done) return
      const body = Buffer.concat(chunks)
      if (!verifySignature(secret, body, req.headers["x-hub-signature"] as string | undefined)) {
        res.writeHead(401)
        res.end()
        return
      }

      let payload: unknown
      try {
        payload = JSON.parse(body.toString("utf8"))
      } catch {
        res.writeHead(204)
        res.end()
        return
      }

      const event =
        typeof (payload as Record<string, unknown>)?.webhookEvent === "string"
          ? ((payload as Record<string, unknown>).webhookEvent as string)
          : undefined
      const issue = (payload as Record<string, unknown>)?.issue as
        | Record<string, unknown>
        | undefined
      const key = typeof issue?.key === "string" ? issue.key : undefined

      if (!event || !RELEVANT_EVENTS.has(event) || !key) {
        res.writeHead(204)
        res.end()
        return
      }

      res.writeHead(202)
      res.end()
      void deps.poke(key).catch(() => {})
    })

    req.on("error", () => {
      done = true
    })
  }
}

export function startWebhook(
  ctx: HandlerCtx,
  port: number,
  secret: string,
  log: (m: string) => void,
): http.Server {
  const handler = createWebhookHandler(secret, { poke: (key) => pokeIssue(ctx, key) })
  const server = http.createServer(handler)
  server.listen(port, () => {
    log(`webhook: listening on :${port}/jira`)
  })
  return server
}
