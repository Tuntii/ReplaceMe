/** Marker on every bot reply so we never re-parse our own comments. */
export const BOT_TAG = "[replaceme]"

/** Primary Jira command prefix (ReplaceMe). */
export const CMD_PREFIX = "rpm"

export type BotVerb =
  | "plan"
  | "approve"
  | "reject"
  | "status"
  | "stop"
  | "resume"
  | "config"
  | "help"

export interface ParsedCommand {
  verb: BotVerb
  /** Rest of the line after the verb (e.g. config: `model xai/grok-4.5`). */
  rest: string
}

/** @deprecated use BotVerb / ParsedCommand */
export type BotCommand = BotVerb

const VERBS = "plan|approve|reject|status|stop|resume|config|help"
/** Prefixes: rpm (primary), @rpm, replaceme. Legacy `rm` accepted with deprecation. */
const PREFIX = `(?:@?${CMD_PREFIX}|@?rm|replaceme)`
const CMD_RE = new RegExp(`^\\s*${PREFIX}\\s+(${VERBS})(?:\\s+(.*))?\\s*$`, "i")
const CMD_LOOSE_RE = new RegExp(
  `(?:^|[\\s>\`])${PREFIX}\\s+(${VERBS})(?:\\s+([^\\n]*))?`,
  "i",
)
const LEGACY_RM_RE = /^\s*@?rm\s+/i

export function isBotMessage(body: string): boolean {
  const t = body.trimStart()
  return (
    t.startsWith(BOT_TAG) ||
    t.includes(BOT_TAG) ||
    /^\[replaceme\]/i.test(t) ||
    /^ReplaceMe\s*[·|]/i.test(t) ||
    t.includes("ReplaceMe  ·  ") ||
    t.includes("ReplaceMe · ")
  )
}

export type ParseCommandResult = ParsedCommand & {
  /** True if the human used legacy `rm` instead of `rpm`. */
  legacyRm?: boolean
}

/** First matching command wins; ignore bot-tagged bodies. */
export function parseCommand(body: string): ParseCommandResult | undefined {
  if (isBotMessage(body)) return undefined
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(CMD_RE)
    if (m) {
      return {
        verb: m[1]!.toLowerCase() as BotVerb,
        rest: (m[2] ?? "").trim(),
        legacyRm: LEGACY_RM_RE.test(line),
      }
    }
  }
  const loose = body.match(CMD_LOOSE_RE)
  if (loose) {
    return {
      verb: loose[1]!.toLowerCase() as BotVerb,
      rest: (loose[2] ?? "").trim(),
      legacyRm: /(?:^|[\s>`])@?rm\s+/i.test(body),
    }
  }
  return undefined
}

/** @deprecated prefer ADF helpers in format.ts — kept for tests / debug plain posts */
export function botReply(text: string): string {
  return `${BOT_TAG} ${text}`
}

/** One-line help for humans. */
export function commandHelpLines(): string[] {
  return [
    `${CMD_PREFIX} plan`,
    `${CMD_PREFIX} approve`,
    `${CMD_PREFIX} reject | ${CMD_PREFIX} stop`,
    `${CMD_PREFIX} status`,
    `${CMD_PREFIX} resume`,
    `${CMD_PREFIX} config`,
    `${CMD_PREFIX} config model <provider/model>`,
    `${CMD_PREFIX} config plan_ai on|off`,
    `${CMD_PREFIX} config auto_plan on|off`,
    `${CMD_PREFIX} config tests on|off`,
    `${CMD_PREFIX} config review on|off`,
    `${CMD_PREFIX} config poll <seconds>`,
    `${CMD_PREFIX} help`,
  ]
}
