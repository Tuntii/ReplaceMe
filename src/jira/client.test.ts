import { afterEach, describe, expect, it, vi } from "vitest"
import { jiraClient, JiraAuthError } from "./client.js"

const cfg = {
  site: "https://x.atlassian.net",
  auth: { kind: "basic" as const, email: "me@x.com", token: "t" },
}

const searchBody = {
  issues: [
    { key: "AB-2", fields: { summary: "second", status: { name: "To Do" }, description: null } },
    { key: "AB-1", fields: { summary: "first", status: { name: "In Progress" }, description: "body" } },
  ],
}

afterEach(() => vi.unstubAllGlobals())

describe("jiraClient", () => {
  it("parses search results into ordered tickets", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(searchBody), { status: 200 })))
    const tickets = await jiraClient(cfg).myOpenIssues("AB")
    expect(tickets.map((t) => t.key)).toEqual(["AB-2", "AB-1"])
    expect(tickets[0]).toMatchObject({ order: 0, description: "", url: "https://x.atlassian.net/browse/AB-2" })
    expect(tickets[1]?.description).toBe("body")
  })

  it("flattens ADF descriptions from getIssue", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            key: "AB-1",
            fields: {
              summary: "s",
              status: { name: "To Do" },
              description: {
                type: "doc",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "do the thing" }],
                  },
                ],
              },
              issuetype: { name: "Task" },
              priority: { name: "High" },
            },
          }),
          { status: 200 },
        ),
      ),
    )
    const t = await jiraClient(cfg).getIssue("AB-1")
    expect(t.description).toBe("do the thing")
    expect(t.issueType).toBe("Task")
    expect(t.priority).toBe("High")
  })

  it("throws JiraAuthError on 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 401 })))
    await expect(jiraClient(cfg).myOpenIssues("AB")).rejects.toThrow(JiraAuthError)
  })

  it("transitionTo maps status name to transition id", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init })
        if (String(url).endsWith("/transitions") && init?.method === "GET") {
          return new Response(
            JSON.stringify({ transitions: [{ id: "31", name: "Review it", to: { name: "In Review" } }] }),
            { status: 200 },
          )
        }
        return new Response(null, { status: 204 })
      }),
    )
    await jiraClient(cfg).transitionTo("AB-1", "in review")
    const post = calls.find((c) => c.init?.method === "POST")
    expect(JSON.parse(String(post?.init?.body))).toEqual({ transition: { id: "31" } })
  })

  it("transitionTo fails with a config hint when no name matches", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ transitions: [{ id: "1", name: "Done", to: { name: "Done" } }] }), { status: 200 })),
    )
    await expect(jiraClient(cfg).transitionTo("AB-1", "In Review")).rejects.toThrow(/map one of \[Done\]/)
  })

  it("listComments maps authors and bodies", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            comments: [
              {
                id: "100",
                body: "rm plan",
                created: "2026-01-01T00:00:00.000Z",
                author: { emailAddress: "me@x.com", displayName: "Me" },
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    )
    const list = await jiraClient(cfg).listComments("AB-1")
    expect(list).toEqual([
      {
        id: "100",
        body: "rm plan",
        created: "2026-01-01T00:00:00.000Z",
        authorEmail: "me@x.com",
        authorDisplayName: "Me",
      },
    ])
  })

  it("addComment posts parentId for threaded replies", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init })
        return new Response(JSON.stringify({ id: "200" }), { status: 201 })
      }),
    )
    await jiraClient(cfg).addComment("AB-1", "hello", { parentId: "100" })
    const post = calls.find((c) => c.init?.method === "POST")
    expect(JSON.parse(String(post?.init?.body))).toEqual({ body: "hello", parentId: 100 })
  })

  it("addReaction returns false when no endpoint works", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 404 })))
    expect(await jiraClient(cfg).addReaction("AB-1", "100", "1f440")).toBe(false)
  })

  it("addReaction returns true on first 204", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })))
    expect(await jiraClient(cfg).addReaction("AB-1", "100", "1f440")).toBe(true)
  })

  it("bearer getAccessToken retries once on 401 with force refresh", async () => {
    const tokens: Array<{ force?: boolean }> = []
    let n = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        n++
        if (n === 1) return new Response("expired", { status: 401 })
        return new Response(
          JSON.stringify({
            key: "AB-1",
            fields: { summary: "s", status: { name: "To Do" }, description: null },
          }),
          { status: 200 },
        )
      }),
    )
    const client = jiraClient({
      site: "https://x.atlassian.net",
      auth: {
        kind: "bearer",
        getAccessToken: async (opts) => {
          tokens.push(opts ?? {})
          return opts?.force ? "fresh" : "stale"
        },
      },
    })
    const t = await client.getIssue("AB-1")
    expect(t.key).toBe("AB-1")
    expect(tokens).toEqual([{ force: false }, { force: true }])
  })
})
