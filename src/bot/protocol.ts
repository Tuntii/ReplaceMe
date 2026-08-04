/** Marker on every bot reply so we never re-parse our own comments. */
export const BOT_TAG = "[replaceme]"

export type BotCommand = "plan" | "approve" | "reject" | "status" | "stop" | "resume"

const CMD_RE = /^\s*(?:@?rm|replaceme)\s+(plan|approve|reject|status|stop|resume)\s*$/i
/** Loose match for ADF-flattened blobs / accidental trailing punctuation */
const CMD_LOOSE_RE = /(?:^|[\s>`])(?:@?rm|replaceme)\s+(plan|approve|reject|status|stop|resume)\b/i

export function isBotMessage(body: string): boolean {
  const t = body.trimStart()
  // plain prefix, code-mark flatten, or ADF panel title we always emit
  return (
    t.startsWith(BOT_TAG) ||
    t.includes(BOT_TAG) ||
    /^\[replaceme\]/i.test(t) ||
    /^ReplaceMe\s*[·|]/i.test(t) ||
    t.includes("ReplaceMe  ·  ") ||
    t.includes("ReplaceMe · ")
  )
}

/** First matching command wins; ignore bot-tagged bodies. */
export function parseCommand(body: string): BotCommand | undefined {
  if (isBotMessage(body)) return undefined
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(CMD_RE)
    if (m) return m[1]!.toLowerCase() as BotCommand
  }
  // whole-body loose (rich text / single-line with junk)
  const loose = body.match(CMD_LOOSE_RE)
  if (loose) return loose[1]!.toLowerCase() as BotCommand
  return undefined
}

/** @deprecated prefer ADF helpers in format.ts — kept for tests / debug plain posts */
export function botReply(text: string): string {
  return `${BOT_TAG} ${text}`
}
