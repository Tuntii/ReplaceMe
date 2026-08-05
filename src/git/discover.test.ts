import { describe, expect, it } from "vitest"
import {
  configRepoList,
  discoverReposFromText,
  primaryRepo,
  resolveTicketRepos,
} from "./discover.js"

describe("discoverReposFromText", () => {
  it("finds github URLs", () => {
    expect(
      discoverReposFromText("see https://github.com/aitrio/frontend and github.com/aitrio/backend.git"),
    ).toEqual(["aitrio/frontend", "aitrio/backend"])
  })

  it("does not invent bare owner/name without github.com", () => {
    // hard URL-only discovery reduces false positives (npm packages, etc.)
    expect(discoverReposFromText("use lodash/fp and aitrio/sem")).toEqual([])
  })
})

describe("resolveTicketRepos (hard allowlist + primary fallback)", () => {
  const cfg = {
    github_repo: "aitrio/default",
    github_repos: ["aitrio/frontend", "aitrio/backend"],
  }

  it("keeps only allowlisted discovered repos", () => {
    const r = resolveTicketRepos(
      {
        summary: "fix",
        description:
          "change https://github.com/aitrio/frontend and https://github.com/evil/other",
      },
      cfg,
    )
    expect(r.repos).toEqual(["aitrio/frontend"])
    expect(r.sources.discoveredDropped).toContain("evil/other")
    expect(r.sources.fallback).toBe("discovered")
  })

  it("falls back to primary only when no discovery", () => {
    const r = resolveTicketRepos({ summary: "x", description: "no links" }, cfg)
    expect(r.repos).toEqual(["aitrio/default"])
    expect(r.sources.fallback).toBe("primary")
  })

  it("never trusts discovery when allowlist empty", () => {
    const r = resolveTicketRepos(
      {
        summary: "x",
        description: "https://github.com/random/repo",
      },
      { github_repos: [] },
    )
    expect(r.repos).toEqual([])
    expect(r.sources.fallback).toBe("none")
  })

  it("filters ticket.repos to allowlist", () => {
    const r = resolveTicketRepos(
      {
        summary: "x",
        description: "",
        repos: ["aitrio/frontend", "outsider/nope"],
      },
      cfg,
    )
    expect(r.repos).toEqual(["aitrio/frontend"])
    expect(r.sources.discoveredDropped).toContain("outsider/nope")
  })
})

describe("configRepoList / primaryRepo", () => {
  it("dedupes primary + list", () => {
    expect(
      configRepoList({
        github_repo: "a/b",
        github_repos: ["a/b", "c/d"],
      }),
    ).toEqual(["a/b", "c/d"])
  })

  it("primary prefers github_repo", () => {
    expect(primaryRepo({ github_repo: "a/b", github_repos: ["c/d"] })).toBe("a/b")
  })
})
