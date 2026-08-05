import { z } from "zod"
import type { Ticket } from "../domain/types.js"
import { bodyToText } from "./adf.js"
import { matchTransition, type JiraTransition } from "./map.js"
import { markdownToAdf } from "./md-adf.js"

export class JiraAuthError extends Error {}

const ISSUE_FIELDS =
  "summary,status,description,issuetype,priority,labels,components,duedate,parent"

const IssueZ = z.object({
  id: z.string().optional(),
  key: z.string(),
  fields: z.object({
    summary: z.string(),
    status: z.object({ name: z.string() }),
    // Cloud often returns ADF object, not a string
    description: z.unknown().nullish(),
    issuetype: z.object({ name: z.string() }).optional(),
    priority: z.object({ name: z.string() }).optional(),
    labels: z.array(z.string()).optional(),
    components: z.array(z.object({ name: z.string() })).optional(),
    duedate: z.string().nullish(),
    parent: z.object({ key: z.string() }).optional(),
  }),
})

const SearchZ = z.object({ issues: z.array(IssueZ) })

function issueToTicket(
  i: z.infer<typeof IssueZ>,
  site: string,
  order: number,
): Ticket {
  return {
    id: i.id,
    key: i.key,
    summary: i.fields.summary,
    description: bodyToText(i.fields.description ?? "").trim(),
    status: i.fields.status.name,
    url: `${site}/browse/${i.key}`,
    order,
    issueType: i.fields.issuetype?.name,
    priority: i.fields.priority?.name,
    labels: i.fields.labels,
    components: i.fields.components?.map((c) => c.name),
    dueDate: i.fields.duedate ?? undefined,
    parentKey: i.fields.parent?.key,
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

/** Options for posting a comment (threaded reply via parentId). */
export interface AddCommentOpts {
  /** Parent comment id — reply in-thread (Jira Cloud threaded comments). */
  parentId?: string
}

/** 👀 — ack that we saw a command before the real reply lands. */
export const EYES_EMOJI_ID = "1f440"

export interface JiraRemoteLink {
  id?: string
  url: string
  title?: string
}

export interface JiraClient {
  myOpenIssues(project: string): Promise<Ticket[]>
  getIssue(key: string): Promise<Ticket>
  listComments(key: string): Promise<JiraComment[]>
  /** Issue web links / remote links (often GitHub URLs). */
  listRemoteLinks(key: string): Promise<JiraRemoteLink[]>
  /**
   * Post a comment. When `opts.parentId` is set, posts as a threaded reply
   * under that comment (avoids top-level comment spam).
   */
  addComment(key: string, body: CommentBody, opts?: AddCommentOpts): Promise<void>
  /**
   * Best-effort emoji reaction on a comment (e.g. 👀 / 1f440).
   * Returns true if the reaction was applied. Public REST does not expose this
   * yet — implementations may soft-fail and return false.
   */
  addReaction(issueKey: string, commentId: string, emojiId?: string): Promise<boolean>
  transitionTo(key: string, statusName: string): Promise<void>
  /** Partial field update (labels, duedate, description ADF, …). */
  updateIssue(key: string, fields: Record<string, unknown>): Promise<void>
  /**
   * Create a sub-task under parent. Returns new issue key, or undefined if
   * the project has no Sub-task type.
   * `description` may be plain markdown-ish text or an ADF doc.
   */
  createSubtask?(
    parentKey: string,
    summary: string,
    opts?: { description?: string | Record<string, unknown> },
  ): Promise<string | undefined>
}

export type JiraClientAuth =
  | { kind: "basic"; email: string; token: string }
  /** Static token (tests / one-shot). Prefer getAccessToken for long-lived serve. */
  | { kind: "bearer"; accessToken: string }
  /**
   * Dynamic OAuth access token. Called per request; pass `{ force: true }` after 401
   * to refresh even if the cache still looks valid.
   */
  | {
      kind: "bearer"
      getAccessToken: (opts?: { force?: boolean }) => Promise<string>
    }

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

  async function authorization(force = false): Promise<string> {
    const auth = cfg.auth
    if (auth.kind === "basic") {
      return `Basic ${Buffer.from(`${auth.email}:${auth.token}`).toString("base64")}`
    }
    if ("getAccessToken" in auth) {
      return `Bearer ${await auth.getAccessToken({ force })}`
    }
    return `Bearer ${auth.accessToken}`
  }

  const canForceRefresh =
    cfg.auth.kind === "bearer" && "getAccessToken" in cfg.auth && Boolean(cfg.auth.getAccessToken)

  async function req(method: string, apiPath: string, body?: unknown): Promise<unknown> {
    const doFetch = async (force: boolean) =>
      fetch(`${apiBase}${apiPath}`, {
        method,
        headers: {
          authorization: await authorization(force),
          accept: "application/json",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })

    let res = await doFetch(false)
    // Access tokens expire ~1h; long-running serve must refresh once and retry
    if (res.status === 401 && canForceRefresh) {
      res = await doFetch(true)
    }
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
        fields: ISSUE_FIELDS,
        maxResults: "50",
      })
      // v3 search returns ADF descriptions
      const data = SearchZ.parse(await req("GET", `/rest/api/3/search/jql?${qs}`))
      return data.issues.map((i, order) => issueToTicket(i, cfg.site, order))
    },

    async getIssue(key) {
      const qs = new URLSearchParams({ fields: ISSUE_FIELDS })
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

    async listRemoteLinks(key) {
      try {
        const raw = await req("GET", `/rest/api/3/issue/${key}/remotelink`)
        if (!Array.isArray(raw)) return []
        return raw
          .map((row: { id?: number | string; object?: { url?: string; title?: string } }) => ({
            id: row.id != null ? String(row.id) : undefined,
            url: row.object?.url ?? "",
            title: row.object?.title,
          }))
          .filter((l) => l.url)
      } catch {
        return []
      }
    },

    async addComment(key, body, opts) {
      // parentId is an undocumented-but-working field for threaded replies
      // (see jira.js#407). Number form is accepted by Cloud.
      const parent =
        opts?.parentId && /^\d+$/.test(opts.parentId) ? { parentId: Number(opts.parentId) } : {}
      // ADF docs need API v3; plain strings still work on v2 wiki markup
      if (typeof body === "string") {
        await req("POST", `/rest/api/2/issue/${key}/comment`, { body, ...parent })
      } else {
        await req("POST", `/rest/api/3/issue/${key}/comment`, { body, ...parent })
      }
    },

    async addReaction(issueKey, commentId, emojiId = EYES_EMOJI_ID) {
      // Jira Cloud has no public reaction REST. Try internal / gateway paths
      // used by the product UI; soft-fail so callers can fall back.
      const attempts: Array<{ method: string; path: string; body?: unknown }> = [
        {
          method: "POST",
          path: `/rest/api/3/issue/${issueKey}/comment/${commentId}/react`,
          body: { emojiId },
        },
        {
          method: "PUT",
          path: `/rest/api/3/issue/${issueKey}/comment/${commentId}/react/${emojiId}`,
        },
        {
          method: "POST",
          path: `/rest/api/3/comment/${commentId}/react`,
          body: { emojiId },
        },
        {
          method: "POST",
          path: `/rest/internal/2/reactions`,
          body: { commentId: Number(commentId), emojiId },
        },
      ]
      const authz = await authorization(false)
      for (const a of attempts) {
        try {
          const res = await fetch(`${apiBase}${a.path}`, {
            method: a.method,
            headers: {
              authorization: authz,
              accept: "application/json",
              ...(a.body ? { "content-type": "application/json" } : {}),
            },
            body: a.body ? JSON.stringify(a.body) : undefined,
          })
          if (res.ok || res.status === 204) return true
          // 404/405 = wrong path; 401/403 = no permission — keep trying others
          if (res.status !== 404 && res.status !== 405) {
            // swallow body; next attempt
          }
        } catch {
          // network — try next
        }
      }
      return false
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

    async updateIssue(key, fields) {
      await req("PUT", `/rest/api/3/issue/${key}`, { fields })
    },

    async createSubtask(parentKey, summary, opts) {
      // Resolve project + sub-task issue type from parent
      const parentRaw = (await req(
        "GET",
        `/rest/api/3/issue/${parentKey}?fields=project,issuetype`,
      )) as {
        fields?: {
          project?: { key?: string }
          issuetype?: { name?: string }
        }
      }
      const projectKey = parentRaw.fields?.project?.key
      if (!projectKey) throw new Error(`no project on ${parentKey}`)

      const meta = (await req(
        "GET",
        `/rest/api/3/issue/createmeta?projectKeys=${encodeURIComponent(projectKey)}&expand=projects.issuetypes.fields`,
      )) as {
        projects?: Array<{
          issuetypes?: Array<{ id: string; name: string; subtask?: boolean }>
        }>
      }
      const types = meta.projects?.[0]?.issuetypes ?? []
      const sub =
        types.find((t) => t.subtask) ||
        types.find((t) => /sub[-\s]?task/i.test(t.name))
      if (!sub) return undefined

      const fields: Record<string, unknown> = {
        project: { key: projectKey },
        parent: { key: parentKey },
        summary: summary.slice(0, 255),
        issuetype: { id: sub.id },
      }
      if (opts?.description) {
        // ADF doc as-is; plain string → markdown-ish ADF
        fields.description =
          typeof opts.description === "string"
            ? markdownToAdf(opts.description, { withMarker: false })
            : opts.description
      }

      const created = (await req("POST", `/rest/api/3/issue`, {
        fields,
      })) as { key?: string }
      return created.key
    },
  }
}
