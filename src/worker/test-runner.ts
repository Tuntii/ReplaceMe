import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"

export interface TestResult {
  ran: boolean
  ok: boolean
  summary: string
  command?: string
}

/**
 * Best-effort project tests. Prefer package.json scripts, else skip cleanly.
 * When run_tests is false, caller should not invoke this.
 */
export function runProjectTests(dir: string): TestResult {
  const pkgPath = path.join(dir, "package.json")
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
        scripts?: Record<string, string>
      }
      const script =
        (pkg.scripts?.test && pkg.scripts.test !== 'echo "Error: no test specified" && exit 1'
          ? "test"
          : undefined) ??
        (pkg.scripts?.["test:unit"] ? "test:unit" : undefined) ??
        (pkg.scripts?.check ? "check" : undefined)
      if (script) {
        const hasPnpm = fs.existsSync(path.join(dir, "pnpm-lock.yaml"))
        const hasNpm = fs.existsSync(path.join(dir, "package-lock.json"))
        const bin = hasPnpm ? "pnpm" : hasNpm ? "npm" : "npm"
        const args = bin === "npm" ? ["run", script] : [script]
        const r = spawnSync(bin, args, {
          cwd: dir,
          encoding: "utf8",
          env: process.env,
          timeout: 600_000,
        })
        const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim()
        const tail = out.slice(-1500)
        if (r.status === 0) {
          return {
            ran: true,
            ok: true,
            command: `${bin} ${args.join(" ")}`,
            summary: `PASS \`${bin} ${args.join(" ")}\`${tail ? `\n\n\`\`\`\n${tail}\n\`\`\`` : ""}`,
          }
        }
        return {
          ran: true,
          ok: false,
          command: `${bin} ${args.join(" ")}`,
          summary: `FAIL \`${bin} ${args.join(" ")}\` (exit ${r.status})\n\n\`\`\`\n${tail || r.error?.message || "no output"}\n\`\`\``,
        }
      }
    } catch (e) {
      return {
        ran: true,
        ok: false,
        summary: `Could not run package tests: ${e instanceof Error ? e.message : e}`,
      }
    }
  }

  // Python / go / make — light probes
  if (fs.existsSync(path.join(dir, "pytest.ini")) || fs.existsSync(path.join(dir, "pyproject.toml"))) {
    const r = spawnSync("pytest", ["-q"], { cwd: dir, encoding: "utf8", timeout: 600_000 })
    if (r.error?.message.includes("ENOENT")) {
      return { ran: false, ok: true, summary: "SKIP: pytest not installed" }
    }
    const tail = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().slice(-1500)
    return {
      ran: true,
      ok: r.status === 0,
      command: "pytest -q",
      summary: r.status === 0 ? `PASS pytest\n${tail}` : `FAIL pytest\n${tail}`,
    }
  }

  if (fs.existsSync(path.join(dir, "Makefile"))) {
    const make = fs.readFileSync(path.join(dir, "Makefile"), "utf8")
    if (/^test:/m.test(make)) {
      const r = spawnSync("make", ["test"], { cwd: dir, encoding: "utf8", timeout: 600_000 })
      const tail = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().slice(-1500)
      return {
        ran: true,
        ok: r.status === 0,
        command: "make test",
        summary: r.status === 0 ? `PASS make test\n${tail}` : `FAIL make test\n${tail}`,
      }
    }
  }

  // Static HTML / empty repo — nothing to run is OK
  return {
    ran: false,
    ok: true,
    summary: "SKIP: no detectable test suite in worktree (static site or empty package scripts)",
  }
}
