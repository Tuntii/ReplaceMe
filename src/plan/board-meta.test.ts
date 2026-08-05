import { describe, expect, it } from "vitest"
import {
  extractBoardMeta,
  normalizeSubtasks,
  sanitizeLabels,
  stripBoardMeta,
} from "./board-meta.js"

describe("extractBoardMeta", () => {
  it("parses rich subtasks and description", () => {
    const md = `# Plan
- [ ] a

\`\`\`replaceme-board
{"labels":["replaceme","ui"],"due_in_days":3,"rewrite_description":true,"description_md":"Uzun bir açıklama buraya","subtasks":[{"summary":"HTML iskelet","description":"index.html ekle, semantic yapı"},"CTA wire"],"acceptance":["mobil ok"],"out_of_scope":["SEO"],"risks":["tasarım belirsiz"]}
\`\`\`
`
    const m = extractBoardMeta(md)
    expect(m?.labels).toEqual(["replaceme", "ui"])
    expect(m?.description_md).toContain("Uzun")
    expect(m?.acceptance).toEqual(["mobil ok"])
    const subs = normalizeSubtasks(m?.subtasks)
    expect(subs?.[0]).toEqual({
      summary: "HTML iskelet",
      description: "index.html ekle, semantic yapı",
    })
    expect(subs?.[1]).toEqual({ summary: "CTA wire" })
  })

  it("strips fence", () => {
    const md = `hello\n\n\`\`\`replaceme-board\n{"labels":["x"]}\n\`\`\`\n`
    expect(stripBoardMeta(md)).toContain("hello")
    expect(stripBoardMeta(md)).not.toContain("replaceme-board")
  })
})

describe("sanitizeLabels", () => {
  it("normalizes", () => {
    expect(sanitizeLabels(["ReplaceMe", "Front End", "front-end"])).toEqual([
      "replaceme",
      "front-end",
    ])
  })
})
