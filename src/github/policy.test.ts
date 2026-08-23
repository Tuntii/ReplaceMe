import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { afterEach, describe, expect, it } from "vitest"
import { checkPlanPath, checkRepoPolicy, type PolicyRunner } from "./policy.js"

describe("checkRepoPolicy", () => {
  it("required checks present -> ok", () => {
    const run: PolicyRunner = (args) => {
      if (args.some((a) => a.includes("protection"))) return { ok: true, out: "build,test" }
      return { ok: true, out: "{}" } // codeowners found
    }
    const [required] = checkRepoPolicy("acme/repo", "main", undefined, run)
    expect(required?.level).toBe("ok")
    expect(required?.detail).toContain("build, test")
  })

  it("branch not protected -> fail", () => {
    const run: PolicyRunner = (args) => {
      if (args.some((a) => a.includes("protection"))) return { ok: false, out: "gh: Branch not protected (HTTP 404)" }
      return { ok: true, out: "{}" }
    }
    const [required] = checkRepoPolicy("acme/repo", "main", undefined, run)
    expect(required?.level).toBe("fail")
    expect(required?.detail).toContain("no required status checks")
  })

  it("403 on protection -> warn, not fail", () => {
    const run: PolicyRunner = (args) => {
      if (args.some((a) => a.includes("protection"))) {
        return { ok: false, out: "gh: Resource not accessible by integration (HTTP 403)" }
      }
      return { ok: true, out: "{}" }
    }
    const [required] = checkRepoPolicy("acme/repo", "main", undefined, run)
    expect(required?.level).toBe("warn")
  })

  it("CODEOWNERS found at .github/CODEOWNERS -> ok", () => {
    const run: PolicyRunner = (args) => {
      if (args.some((a) => a.includes("protection"))) return { ok: true, out: "build" }
      if (args.some((a) => a.includes(".github/CODEOWNERS"))) return { ok: true, out: "{}" }
      return { ok: false, out: "gh: Not Found (HTTP 404)" }
    }
    const [, codeowners] = checkRepoPolicy("acme/repo", "main", undefined, run)
    expect(codeowners?.level).toBe("ok")
    expect(codeowners?.detail).toContain(".github/CODEOWNERS")
  })

  it("no CODEOWNERS anywhere -> warn", () => {
    const run: PolicyRunner = (args) => {
      if (args.some((a) => a.includes("protection"))) return { ok: true, out: "build" }
      return { ok: false, out: "gh: Not Found (HTTP 404)" }
    }
    const [, codeowners] = checkRepoPolicy("acme/repo", "main", undefined, run)
    expect(codeowners?.level).toBe("warn")
    expect(codeowners?.detail).toContain("no CODEOWNERS")
  })

  it("gh missing entirely -> warn, no throw", () => {
    const run: PolicyRunner = () => ({ ok: false, out: "spawnSync gh ENOENT" })
    expect(() => checkRepoPolicy("acme/repo", "main", undefined, run)).not.toThrow()
    const findings = checkRepoPolicy("acme/repo", "main", undefined, run)
    for (const f of findings) expect(f.level).toBe("warn")
  })
})

describe("checkPlanPath", () => {
  let tmp: string

  afterEach(() => {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
  })

  it("fails when docs/plans/ is gitignored", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-policy-"))
    execFileSync("git", ["init", "-q"], { cwd: tmp })
    fs.writeFileSync(path.join(tmp, ".gitignore"), "docs/\n")
    execFileSync("git", ["add", ".gitignore"], { cwd: tmp })
    const finding = checkPlanPath(tmp)
    expect(finding.level).toBe("fail")
  })

  it("ok when docs/plans/ is not ignored", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-policy-"))
    execFileSync("git", ["init", "-q"], { cwd: tmp })
    const finding = checkPlanPath(tmp)
    expect(finding.level).toBe("ok")
  })
})

describe("checkPlanPath on a directory that is not a git repo", () => {
  it("warns instead of claiming the plan path is fine", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-nonrepo-"))
    try {
      const f = checkPlanPath(dir)
      expect(f.level).toBe("warn")
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
