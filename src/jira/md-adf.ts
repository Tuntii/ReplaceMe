/**
 * Lightweight markdown → ADF for issue descriptions (not a full MD engine).
 * Supports: headings, paragraphs, bullet lists, blank-line splits.
 */
import {
  adfDoc,
  bulletList,
  heading,
  paragraph,
  text,
  type AdfNode,
} from "./adf-build.js"

const MARKER = "[replaceme-plan]"

export function markdownToAdf(md: string, opts?: { withMarker?: boolean }): AdfNode {
  const nodes: AdfNode[] = []
  if (opts?.withMarker !== false) {
    nodes.push(paragraph(text(MARKER)))
  }

  const blocks = md.replace(/\r\n/g, "\n").trim().split(/\n{2,}/)
  for (const block of blocks) {
    const t = block.trim()
    if (!t || t === MARKER) continue

    const headingMatch = /^(#{1,3})\s+(.+)$/m.exec(t)
    if (headingMatch && t.split("\n").length === 1) {
      const level = Math.min(headingMatch[1]!.length + 1, 4) as 2 | 3 | 4
      nodes.push(heading(level, headingMatch[2]!.trim().slice(0, 255)))
      continue
    }

    // heading then body in same block
    if (headingMatch && t.startsWith("#")) {
      const lines = t.split("\n")
      const first = lines[0]!
      const hm = /^(#{1,3})\s+(.+)$/.exec(first)
      if (hm) {
        const level = Math.min(hm[1]!.length + 1, 4) as 2 | 3 | 4
        nodes.push(heading(level, hm[2]!.trim().slice(0, 255)))
        const rest = lines.slice(1).join("\n").trim()
        if (rest) pushBody(nodes, rest)
        continue
      }
    }

    pushBody(nodes, t)
  }

  if (nodes.length === 0) nodes.push(paragraph(text("(empty)")))
  return adfDoc(...nodes)
}

function pushBody(nodes: AdfNode[], t: string): void {
  const lines = t.split("\n")
  const allBullets = lines.every((l) => !l.trim() || /^[-*•]\s+/.test(l.trim()) || /^\d+[.)]\s+/.test(l.trim()))
  if (allBullets) {
    const items = lines
      .map((l) => l.replace(/^[-*•]\s+/, "").replace(/^\d+[.)]\s+/, "").trim())
      .filter(Boolean)
      .map((i) => i.slice(0, 800))
    if (items.length) nodes.push(bulletList(...items))
    return
  }
  nodes.push(paragraph(text(t.replace(/\s+/g, " ").trim().slice(0, 5000))))
}

export { MARKER as DESC_MARKER }
