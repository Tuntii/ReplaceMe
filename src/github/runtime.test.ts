import { afterEach, describe, expect, it, vi } from "vitest"
import type { Config } from "../config/load.js"
import { clearInstallationTokenCache, githubProcessEnv, isAppAuth } from "./runtime.js"

const base: Config = {
  site: "https://x.atlassian.net",
  email: "bot@x.com",
  project: "AB",
  repo: "/repo",
  github_repos: [],
  base_branch: "main",
  opencode_bin: "opencode",
  poll_interval_sec: 15,
  webhook_port: 0,
  ci_wait_sec: 600,
  plan_ai: false,
  auto_plan_on_assign: true,
  run_tests: true,
  auto_review: true,
  identity: { display_name: "ReplaceMe", mode: "bot" },
  github: {
    auth: "app",
    app_id: "1",
    installation_id: "99",
    private_key_path: "/tmp/nope.pem",
  },
  jira: { auth: "token" },
  status: { in_progress: "In Progress", in_review: "In Review", blocked: "Blocked" },
}

afterEach(() => {
  clearInstallationTokenCache()
  vi.restoreAllMocks()
})

describe("isAppAuth", () => {
  it("detects app mode", () => {
    expect(isAppAuth(base)).toBe(true)
    expect(isAppAuth({ ...base, github: { ...base.github, auth: "pat" } })).toBe(false)
  })
})

describe("githubProcessEnv", () => {
  it("pat mode returns process env without minting", async () => {
    const env = await githubProcessEnv({ ...base, github: { auth: "pat" } })
    expect(env.PATH).toBe(process.env.PATH)
  })
})
