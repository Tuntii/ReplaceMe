import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"

/** OpenCode stores provider credentials here (not ReplaceMe keychain). */
export function opencodeAuthPath(): string {
  const xdg = process.env.XDG_DATA_HOME
  const base = xdg ? xdg : path.join(os.homedir(), ".local", "share")
  return path.join(base, "opencode", "auth.json")
}

export interface OpencodeCredential {
  provider: string
  type: string
}

/** Read configured OpenCode providers from auth.json (no secret values). */
export function listOpencodeCredentials(): OpencodeCredential[] {
  const file = opencodeAuthPath()
  if (!fs.existsSync(file)) return []
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, { type?: string }>
    return Object.entries(raw).map(([provider, v]) => ({
      provider,
      type: typeof v?.type === "string" ? v.type : "unknown",
    }))
  } catch {
    return []
  }
}

export function hasOpencodeCredentials(): boolean {
  return listOpencodeCredentials().length > 0
}

/**
 * List models via `opencode models` (format: provider/model).
 * Optionally filter to providers that have credentials (plus free "opencode/" models).
 */
export function listOpencodeModels(bin: string, opts?: { credentialProviders?: string[] }): string[] {
  const r = spawnSync(bin, ["models"], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })
  if (r.status !== 0) return []
  const lines = (r.stdout ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("┌") && !l.startsWith("│") && !l.startsWith("●") && !l.startsWith("└"))
    // models are provider/name
    .filter((l) => /^[\w.-]+\/[\w.-]+/.test(l))
    .map((l) => l.split(/\s+/)[0]!)

  const unique = [...new Set(lines)]
  const providers = opts?.credentialProviders
  if (!providers?.length) return unique

  const allow = new Set(providers.map((p) => p.toLowerCase()))
  // Built-in free tier models often use provider id "opencode"
  allow.add("opencode")
  return unique.filter((m) => {
    const p = m.split("/")[0]?.toLowerCase()
    return p ? allow.has(p) : false
  })
}

/** Spawn interactive `opencode auth login` (user picks provider in TUI). */
export function runOpencodeAuthLogin(bin: string): { ok: boolean; detail: string } {
  const r = spawnSync(bin, ["auth", "login"], {
    encoding: "utf8",
    stdio: "inherit",
  })
  if (r.status === 0) return { ok: true, detail: "opencode auth login finished" }
  return {
    ok: false,
    detail: `opencode auth login exited ${r.status ?? "?"} — run manually: ${bin} auth login`,
  }
}
