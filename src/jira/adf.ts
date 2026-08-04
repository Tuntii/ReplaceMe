/** Flatten Jira ADF (Atlassian Document Format) or plain string to text. */
export function bodyToText(body: unknown): string {
  if (body == null) return ""
  if (typeof body === "string") {
    const t = body.trim()
    // sometimes Cloud returns stringified ADF
    if (t.startsWith("{") && t.includes('"type"')) {
      try {
        return bodyToText(JSON.parse(t))
      } catch {
        return body
      }
    }
    return body
  }
  if (typeof body !== "object") return String(body)

  const parts: string[] = []
  walk(body, parts)
  return parts.join("\n").trim()
}

function walk(node: unknown, out: string[]): void {
  if (node == null) return
  if (typeof node === "string") {
    out.push(node)
    return
  }
  if (typeof node !== "object") return
  const n = node as Record<string, unknown>
  if (typeof n.text === "string") out.push(n.text)
  if (Array.isArray(n.content)) {
    for (const child of n.content) walk(child, out)
  }
}
