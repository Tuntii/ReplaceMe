/**
 * Minimal Atlassian Document Format builders for Jira Cloud comment bodies.
 * @see https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/
 */

export type AdfNode = Record<string, unknown>

export function adfDoc(...content: AdfNode[]): AdfNode {
  return { type: "doc", version: 1, content }
}

export function paragraph(...content: AdfNode[]): AdfNode {
  return { type: "paragraph", content: content.length ? content : [] }
}

export function text(value: string, marks?: AdfNode[]): AdfNode {
  const n: AdfNode = { type: "text", text: value }
  if (marks?.length) n.marks = marks
  return n
}

export function strong(value: string): AdfNode {
  return text(value, [{ type: "strong" }])
}

export function em(value: string): AdfNode {
  return text(value, [{ type: "em" }])
}

export function code(value: string): AdfNode {
  return text(value, [{ type: "code" }])
}

export function heading(level: 1 | 2 | 3 | 4 | 5 | 6, value: string): AdfNode {
  return { type: "heading", attrs: { level }, content: [text(value)] }
}

export function bulletList(...items: string[]): AdfNode {
  return {
    type: "bulletList",
    content: items.map((item) => ({
      type: "listItem",
      content: [paragraph(text(item))],
    })),
  }
}

export function orderedList(...items: string[]): AdfNode {
  return {
    type: "orderedList",
    content: items.map((item) => ({
      type: "listItem",
      content: [paragraph(text(item))],
    })),
  }
}

export function codeBlock(value: string, language = "markdown"): AdfNode {
  return {
    type: "codeBlock",
    attrs: { language },
    content: value ? [text(value)] : [],
  }
}

export function rule(): AdfNode {
  return { type: "rule" }
}

export type PanelType = "info" | "note" | "success" | "warning" | "error"

export function panel(panelType: PanelType, ...content: AdfNode[]): AdfNode {
  return {
    type: "panel",
    attrs: { panelType },
    content: content.length ? content : [paragraph()],
  }
}

/** Invisible-ish machine marker so we never re-parse our own comments. */
export function botMarkerParagraph(): AdfNode {
  return paragraph(code("[replaceme]"))
}
