import { z } from "zod"
import type { Ticket } from "../domain/types.js"
import { matchTransition, type JiraTransition } from "./map.js"

export class JiraAuthError extends Error {}

const IssueZ = z.object({
  key: z.string(),
  fields: z.object({
    summary: z.string(),
    status: z.object({ name: z.string() }),
    description: z.string().nullish(),
  }),
})

const SearchZ = z.object({ issues: z.array(IssueZ) })

const TransitionsZ = z.object({
  transitions: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      to: z.object({ name: z.string().optional() }).optional(),
    }),
  ),
})

export interface JiraClient {
  myOpenIssues(project: string): Promise<Ticket[]>
  addComment(key: string, text: string): Promise<void>
  transitionTo(key: string, statusName: string): Promise<void>
}

export function jiraClient(cfg: { site: string; email: string; token: string }): JiraClient {
  const auth = `Basic ${Buffer.from(`${cfg.email}:${cfg.token}`).toString("base64")}`

  async function req(method: string, apiPath: string, body?: unknown): Promise<unknown> {
    const res = await fetch(`${cfg.site}${apiPath}`, {
      method,
      headers: {
        authorization: auth,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (res.status === 401 || res.status === 403) {
      throw new JiraAuthError(`jira auth failed (${res.status}) — fix keychain token via \`replaceme auth\``)
    }
    if (!res.ok) {
      throw new Error(`jira ${method} ${apiPath}: ${res.status} ${(await res.text()).slice(0, 300)}`)
    }
    return res.status === 204 ? undefined : res.json()
  }

  return {
    async myOpenIssues(project) {
      const jql = `project = ${project} AND assignee = currentUser() AND statusCategory != Done ORDER BY rank`
      const qs = new URLSearchParams({ jql, fields: "summary,status,description", maxResults: "50" })
      const data = SearchZ.parse(await req("GET", `/rest/api/2/search/jql?${qs}`))
      return data.issues.map((i, order) => ({
        key: i.key,
        summary: i.fields.summary,
        description: i.fields.description ?? "",
        status: i.fields.status.name,
        url: `${cfg.site}/browse/${i.key}`,
        order,
      }))
    },

    async addComment(key, text) {
      await req("POST", `/rest/api/2/issue/${key}/comment`, { body: text })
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
