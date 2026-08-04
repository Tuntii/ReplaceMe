import readline from "node:readline/promises"

export type Rl = readline.Interface

export function createRl(): Rl {
  return readline.createInterface({ input: process.stdin, output: process.stderr })
}

export function banner(title: string, lines: string[] = []): void {
  const bar = "─".repeat(Math.max(40, title.length + 4))
  console.log(`\n${bar}`)
  console.log(`  ${title}`)
  console.log(bar)
  for (const l of lines) console.log(l)
  if (lines.length) console.log("")
}

export function step(n: number, total: number, title: string): void {
  console.log(`\n▸ Step ${n}/${total} — ${title}`)
  console.log("  " + "·".repeat(36))
}

export function ok(msg: string): void {
  console.log(`  ✓ ${msg}`)
}

export function warn(msg: string): void {
  console.error(`  ! ${msg}`)
}

export function tip(msg: string): void {
  console.log(`  → ${msg}`)
}

export async function ask(
  rl: Rl,
  label: string,
  opts?: { default?: string; required?: boolean },
): Promise<string> {
  const def = opts?.default
  const hint = def !== undefined && def !== "" ? ` [${def}]` : ""
  const answer = (await rl.question(`  ${label}${hint}: `)).trim()
  const value = answer || def || ""
  if (opts?.required !== false && !value) {
    console.error("  (required)")
    return ask(rl, label, opts)
  }
  return value
}

export async function yn(rl: Rl, label: string, defaultYes: boolean): Promise<boolean> {
  const d = defaultYes ? "Y/n" : "y/N"
  const answer = (await rl.question(`  ${label} (${d}): `)).trim().toLowerCase()
  if (!answer) return defaultYes
  return answer === "y" || answer === "yes"
}

export async function choose(
  rl: Rl,
  label: string,
  options: { id: string; label: string; hint?: string }[],
  defaultId?: string,
): Promise<string> {
  console.log(`  ${label}`)
  for (let i = 0; i < options.length; i++) {
    const o = options[i]!
    const mark = defaultId === o.id ? "*" : " "
    console.log(`    ${i + 1}) [${mark}] ${o.label}${o.hint ? ` — ${o.hint}` : ""}`)
  }
  const defIdx = defaultId ? options.findIndex((o) => o.id === defaultId) + 1 : 1
  const raw = await ask(rl, "Choice", { default: String(defIdx || 1) })
  const n = Number.parseInt(raw, 10)
  if (n >= 1 && n <= options.length) return options[n - 1]!.id
  const byId = options.find((o) => o.id === raw || o.label.toLowerCase() === raw.toLowerCase())
  if (byId) return byId.id
  warn("invalid choice, try again")
  return choose(rl, label, options, defaultId)
}

export function normalizeSite(raw: string): string {
  let s = raw.trim().replace(/\/+$/, "")
  if (s && !/^https?:\/\//i.test(s)) s = `https://${s}`
  return s.replace(/\/browse\/.*$/i, "")
}

export function expandHome(p: string): string {
  if (p.startsWith("~/")) {
    return `${process.env.HOME ?? ""}${p.slice(1)}`
  }
  if (p === "~") return process.env.HOME ?? p
  return p
}
