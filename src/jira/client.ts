import { z } from "zod"
import type { Ticket } from "../domain/types.js"
import { bodyToText } from "./adf.js"
import { matchTransition, type JiraTransition } from "./map.js"

export class JiraAuthError extends Error {}

const IssueZ = z.object({
  key: z.string(),
  fields: z.object({
    summary: z.string(),
    status: z.object({ name: z.string() }),
    // Cloud often returns ADF object, not a string
    description: z.unknown().nullish(),
    issuetype: z.object({ name: z.string() }).optional(),
    priority: z.object({ name: z.string() }).optional(),
  }),
})

const SearchZ = z.object({ issues: z.array(IssueZ) })

function issueToTicket(
  i: z.infer<typeof IssueZ>,
  site: string,
  order: number,
): Ticket {
  return {
    key: i.key,
    summary: i.fields.summary,
    description: bodyToText(i.fields.description ?? "").trim(),
    status: i.fields.status.name,
    url: `${site}/browse/${i.key}`,
    order,
    issueType: i.fields.issuetype?.name,
    priority: i.fields.priority?.name,
  }
}

const TransitionsZ = z.object({
  transitions: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      to: z.object({ name: z.string().optional() }).optional(),
    }),
  ),
})

/** Jira REST v2 comment (body is plain/wiki string). */
export interface JiraComment {
  id: string
  body: string
  created: string
  authorEmail?: string
  authorDisplayName?: string
}

const CommentsZ = z.object({
  comments: z.array(
    z.object({
      id: z.string(),
      body: z.union([z.string(), z.unknown()]),
      created: z.string(),
      author: z
        .object({
          emailAddress: z.string().optional(),
          displayName: z.string().optional(),
        })
        .optional(),
    }),
  ),
})

function commentBodyToText(body: unknown): string {
  return bodyToText(body)
}

/** Plain wiki/string or ADF doc (API v3). */
export type CommentBody = string | Record<string, unknown>

export interface JiraClient {
  myOpenIssues(project: string): Promise<Ticket[]>
  getIssue(key: string): Promise<Ticket>
  listComments(key: string): Promise<JiraComment[]>
  addComment(key: string, body: CommentBody): Promise<void>
  transitionTo(key: string, statusName: string): Promise<void>
}

export type JiraClientAuth =
  | { kind: "basic"; email: string; token: string }
  | { kind: "bearer"; accessToken: string }

/**
 * @param site  Browse base, e.g. https://x.atlassian.net (issue URLs)
 * @param apiBase  REST base. Basic: same as site. OAuth: https://api.atlassian.com/ex/jira/{cloudId}
 */
export function jiraClient(cfg: {
  site: string
  apiBase?: string
  auth: JiraClientAuth
}): JiraClient {
  const apiBase = (cfg.apiBase ?? cfg.site).replace(/\/+$/, "")
  const authorization =
    cfg.auth.kind === "basic"
      ? `Basic ${Buffer.from(`${cfg.auth.email}:${cfg.auth.token}`).toString("base64")}`
      : `Bearer ${cfg.auth.accessToken}`

  async function req(method: string, apiPath: string, body?: unknown): Promise<unknown> {
    const res = await fetch(`${apiBase}${apiPath}`, {
      method,
      headers: {
        authorization,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (res.status === 401 || res.status === 403) {
      throw new JiraAuthError(
        `jira auth failed (${res.status}) — run \`replaceme auth-jira\` (oauth) or \`replaceme auth\` (api token)`,
      )
    }
    if (!res.ok) {
      throw new Error(`jira ${method} ${apiPath}: ${res.status} ${(await res.text()).slice(0, 300)}`)
    }
    return res.status === 204 ? undefined : res.json()
  }

  return {
    async myOpenIssues(project) {
      const jql = `project = ${project} AND assignee = currentUser() AND statusCategory != Done ORDER BY rank`
      const qs = new URLSearchParams({
        jql,
        fields: "summary,status,description,issuetype,priority",
        maxResults: "50",
      })
      // v3 search returns ADF descriptions
      const data = SearchZ.parse(await req("GET", `/rest/api/3/search/jql?${qs}`))
      return data.issues.map((i, order) => issueToTicket(i, cfg.site, order))
    },

    async getIssue(key) {
      const qs = new URLSearchParams({ fields: "summary,status,description,issuetype,priority" })
      const data = IssueZ.parse(await req("GET", `/rest/api/3/issue/${key}?${qs}`))
      return issueToTicket(data, cfg.site, 0)
    },

    async listComments(key) {
      // v3 returns ADF bodies; bodyToText flattens them for command parsing
      const data = CommentsZ.parse(await req("GET", `/rest/api/3/issue/${key}/comment?maxResults=100`))
      return data.comments.map((c) => ({
        id: c.id,
        body: commentBodyToText(c.body),
        created: c.created,
        authorEmail: c.author?.emailAddress,
        authorDisplayName: c.author?.displayName,
      }))
    },

    async addComment(key, body) {
      // ADF docs need API v3; plain strings still work on v3 as wiki? — use v3 for ADF, v2 for string
      if (typeof body === "string") {
        await req("POST", `/rest/api/2/issue/${key}/comment`, { body })
      } else {
        await req("POST", `/rest/api/3/issue/${key}/comment`, { body })
      }
    },

    async transitionTo(key, statusName) {
      const data = TransitionsZ.parse(await req("GET", `/rest/api/2/issue/${key}/transitions`))
      const t = matchTransition(data.transitions as JiraTransition[], statusName)
      if (!t) {
        const names = data.transitions.map((x) => x.to?.name ?? x.name).join(", ")
        throw new Error(`no transition to '${statusName}' for ${key} — map one of [${names}] in config.toml [status]`)
      }
      await req("POST", `/rest/api/2/issue/${key}/transitions`, { transition: { id: t.id } })
    },
  }
}
