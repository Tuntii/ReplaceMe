/**
 * Interactive CLI prompts via @clack/prompts (arrows, space multi-select, pretty wizard).
 * Call sites may still pass a legacy `Rl` first arg for API compat — it is ignored.
 *
 * Wizard back navigation:
 * - select/confirm: choose "← Back"
 * - text: type `back`, `..`, or `<` then enter
 */
import * as p from "@clack/prompts"

/** @deprecated unused with Clack; kept so existing call signatures compile. */
export type Rl = { close: () => void }

export function createRl(): Rl {
  return { close: () => {} }
}

/** Sentinel for "go to previous wizard step". */
export const BACK = Symbol("wizard.back")
export type Nav<T> = T | typeof BACK

export function isBack(v: unknown): v is typeof BACK {
  return v === BACK
}

const BACK_VALUE = "__replaceme_back__"

function isBackToken(raw: string): boolean {
  const t = raw.trim().toLowerCase()
  return t === "back" || t === ".." || t === "<" || t === "b"
}

function onCancel(): never {
  p.cancel("Cancelled.")
  process.exit(0)
}

function unwrap<T>(value: T | symbol): T {
  if (p.isCancel(value)) onCancel()
  return value
}

export function banner(title: string, lines: string[] = []): void {
  p.intro(title)
  if (lines.length) {
    p.note(lines.join("\n"), " ")
  }
}

export function step(n: number, total: number, title: string): void {
  p.log.step(`Step ${n}/${total} — ${title}`)
}

export function ok(msg: string): void {
  p.log.success(msg)
}

export function warn(msg: string): void {
  p.log.warn(msg)
}

export function tip(msg: string): void {
  p.log.info(msg)
}

export function outro(msg: string): void {
  p.outro(msg)
}

/** Text input. First arg may be legacy Rl (ignored). */
export async function ask(
  _rl: Rl | null | undefined,
  label: string,
  opts?: { default?: string; required?: boolean; placeholder?: string; allowBack?: boolean },
): Promise<string> {
  const required = opts?.required !== false
  const allowBack = opts?.allowBack === true
  for (;;) {
    const value = unwrap(
      await p.text({
        message: allowBack ? `${label}  (back / .. to go previous)` : label,
        placeholder: opts?.placeholder ?? (allowBack ? "back" : undefined),
        defaultValue: opts?.default,
        initialValue: opts?.default,
        validate(v) {
          const raw = (v ?? "").trim()
          if (allowBack && isBackToken(raw)) return undefined
          const t = raw || opts?.default || ""
          if (required && !t) return "Required"
          return undefined
        },
      }),
    )
    const raw = String(value ?? "").trim()
    if (allowBack && isBackToken(raw)) return BACK_VALUE
    const t = raw || opts?.default || ""
    if (!required || t) return t
  }
}

/**
 * Text with optional wizard back. Prefer this in multi-step setup.
 * Type `back`, `..`, or `<` to go previous.
 */
export async function askNav(
  rl: Rl | null | undefined,
  label: string,
  opts?: { default?: string; required?: boolean; placeholder?: string; allowBack?: boolean },
): Promise<Nav<string>> {
  const allowBack = opts?.allowBack !== false
  const v = await ask(rl, label, { ...opts, allowBack })
  if (v === BACK_VALUE) return BACK
  return v
}

/** Password / secret (masked). */
export async function askSecret(
  _rl: Rl | null | undefined,
  label: string,
  opts?: { required?: boolean },
): Promise<string> {
  const required = opts?.required !== false
  const value = unwrap(
    await p.password({
      message: label,
      validate(v) {
        if (required && !(v ?? "").trim()) return "Required"
        return undefined
      },
    }),
  )
  return String(value ?? "").trim()
}

/** Secret with ← Back (select gate, then masked input). */
export async function askSecretNav(
  rl: Rl | null | undefined,
  label: string,
  opts?: { required?: boolean },
): Promise<Nav<string>> {
  const gate = await choose(rl, label, [
    { id: "enter", label: "Enter secret…", hint: "masked input" },
    { id: BACK_VALUE, label: "← Back", hint: "previous step" },
  ])
  if (gate === BACK_VALUE) return BACK
  return askSecret(rl, label, opts)
}

export async function yn(
  _rl: Rl | null | undefined,
  label: string,
  defaultYes: boolean,
): Promise<boolean> {
  return unwrap(
    await p.confirm({
      message: label,
      initialValue: defaultYes,
    }),
  )
}

/** Yes / No / ← Back for multi-step wizards. */
export async function ynNav(
  _rl: Rl | null | undefined,
  label: string,
  defaultYes: boolean,
): Promise<Nav<boolean>> {
  const id = await choose(
    null,
    label,
    [
      { id: "yes", label: "Yes", hint: defaultYes ? "default" : undefined },
      { id: "no", label: "No", hint: !defaultYes ? "default" : undefined },
      { id: BACK_VALUE, label: "← Back", hint: "previous step" },
    ],
    defaultYes ? "yes" : "no",
  )
  if (id === BACK_VALUE) return BACK
  return id === "yes"
}

export type ChoiceOption = { id: string; label: string; hint?: string }

/** Single-select (↑↓, enter). With allowBack, first option is ← Back. */
export async function choose(
  _rl: Rl | null | undefined,
  label: string,
  options: ChoiceOption[],
  defaultId?: string,
  opts?: { allowBack?: boolean },
): Promise<string> {
  if (options.length === 0) throw new Error("choose: no options")
  const allowBack = opts?.allowBack === true
  const full = allowBack
    ? [{ id: BACK_VALUE, label: "← Back", hint: "previous step" }, ...options]
    : options
  const initial =
    defaultId && full.some((o) => o.id === defaultId)
      ? defaultId
      : allowBack
        ? (options[0]?.id ?? BACK_VALUE)
        : full[0]!.id
  return unwrap(
    await p.select({
      message: label,
      initialValue: initial,
      options: full.map((o) => ({
        value: o.id,
        label: o.label,
        hint: o.hint,
      })),
    }),
  )
}

/** choose that returns BACK symbol when user picks ← Back. */
export async function chooseNav(
  rl: Rl | null | undefined,
  label: string,
  options: ChoiceOption[],
  defaultId?: string,
): Promise<Nav<string>> {
  const id = await choose(rl, label, options, defaultId, { allowBack: true })
  if (id === BACK_VALUE) return BACK
  return id
}

/**
 * Multi-select (↑↓ move, space toggle, enter confirm).
 * Returns selected option ids (may be empty if required=false).
 * With allowBack: after selection, confirm continue / re-edit / back.
 */
export async function multiChoose(
  _rl: Rl | null | undefined,
  label: string,
  options: ChoiceOption[],
  opts?: { defaultIds?: string[]; required?: boolean; maxItems?: number },
): Promise<string[]> {
  if (options.length === 0) return []
  const required = opts?.required !== false
  const initial = (opts?.defaultIds ?? []).filter((id) => options.some((o) => o.id === id))
  const value = unwrap(
    await p.multiselect({
      message: label,
      options: options.map((o) => ({
        value: o.id,
        label: o.label,
        hint: o.hint,
      })),
      initialValues: initial.length ? initial : required ? [options[0]!.id] : [],
      required,
      maxItems: opts?.maxItems,
    }),
  )
  return value as string[]
}

/** Multi-select with post confirm: Continue / Edit again / ← Back. */
export async function multiChooseNav(
  rl: Rl | null | undefined,
  label: string,
  options: ChoiceOption[],
  opts?: { defaultIds?: string[]; required?: boolean; maxItems?: number },
): Promise<Nav<string[]>> {
  if (options.length === 0) return []
  let defaults = opts?.defaultIds
  for (;;) {
    const selected = await multiChoose(rl, `${label}  (space toggle)`, options, {
      ...opts,
      defaultIds: defaults,
    })
    const next = await choose(null, "Continue with this selection?", [
      {
        id: "ok",
        label: "Continue",
        hint: selected.length ? selected.join(", ") : "(none)",
      },
      { id: "redo", label: "Edit again", hint: "re-open multi-select" },
      { id: BACK_VALUE, label: "← Back", hint: "previous step" },
    ])
    if (next === BACK_VALUE) return BACK
    if (next === "ok") return selected
    defaults = selected
  }
}

export function normalizeSite(raw: string): string {
  let s = raw.trim().replace(/\/+$/, "")
  if (s && !/^https?:\/\//i.test(s)) s = `https://${s}`
  return s.replace(/\/browse\/.*$/i, "")
}

export function expandHome(path: string): string {
  if (path.startsWith("~/")) {
    return `${process.env.HOME ?? ""}${path.slice(1)}`
  }
  if (path === "~") return process.env.HOME ?? path
  return path
}

/** Spinner helper for long setup steps. */
export function spinner(message: string): {
  start: (msg?: string) => void
  stop: (msg?: string) => void
  error: (msg?: string) => void
} {
  const s = p.spinner()
  return {
    start: (msg) => s.start(msg ?? message),
    stop: (msg) => s.stop(msg ?? message),
    error: (msg) => s.stop(msg ?? message),
  }
}
