import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

export interface PrereqResult {
  name: string
  ok: boolean
  detail: string
  required: boolean
}

function which(bin: string): string | undefined {
  const r = spawnSync("which", [bin], { encoding: "utf8" })
  if (r.status !== 0) return undefined
  return r.stdout.trim() || undefined
}

function version(bin: string, args: string[]): string {
  const r = spawnSync(bin, args, { encoding: "utf8" })
  return (r.stdout || r.stderr || "").trim().split("\n")[0] ?? ""
}

/** Check Node/git/gh/opencode before setup continues. */
export function checkPrerequisites(opts?: { opencodeBin?: string; repo?: string }): PrereqResult[] {
  const out: PrereqResult[] = []
  const nodeMajor = Number(process.versions.node.split(".")[0])
  out.push({
    name: "node",
    ok: nodeMajor >= 22,
    detail: `v${process.versions.node}${nodeMajor >= 22 ? "" : " (need >= 22)"}`,
    required: true,
  })

  const git = which("git")
  out.push({
    name: "git",
    ok: Boolean(git),
    detail: git ? `${git} (${version("git", ["--version"])})` : "not on PATH",
    required: true,
  })

  const gh = which("gh")
  out.push({
    name: "gh",
    ok: Boolean(gh),
    detail: gh ? `${gh} (${version("gh", ["--version"])})` : "not on PATH — needed for PR create/review",
    required: true,
  })

  const oc = opts?.opencodeBin ?? "opencode"
  const ocPath = which(oc)
  out.push({
    name: "opencode",
    ok: Boolean(ocPath),
    detail: ocPath
      ? `${ocPath} (${version(oc, ["--version"]) || "ok"})`
      : `"${oc}" not on PATH — install from https://opencode.ai`,
    required: true,
  })

  if (opts?.repo) {
    const repo = path.resolve(opts.repo)
    const exists = fs.existsSync(repo)
    const isGit = exists && fs.existsSync(path.join(repo, ".git"))
    out.push({
      name: "repo",
      ok: isGit,
      detail: !exists ? `missing: ${repo}` : !isGit ? `not a git repo: ${repo}` : repo,
      required: true,
    })
  }

  return out
}

export function printPrereqs(results: PrereqResult[]): { ok: boolean; requiredFailed: boolean } {
  let requiredFailed = false
  for (const r of results) {
    const tag = r.ok ? "OK  " : r.required ? "FAIL" : "WARN"
    console.log(`  ${tag}  ${r.name.padEnd(12)} ${r.detail}`)
    if (!r.ok && r.required) requiredFailed = true
  }
  return { ok: !requiredFailed, requiredFailed }
}
