import { afterEach, describe, expect, it, vi } from "vitest"
import { jiraClient, JiraAuthError } from "./client.js"

const cfg = { site: "https://x.atlassian.net", email: "me@x.com", token: "t" }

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
})
