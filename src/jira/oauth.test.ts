import { describe, expect, it } from "vitest"
import { authorizeUrl, matchCloudId, type AccessibleResource } from "./oauth.js"

describe("authorizeUrl", () => {
  it("includes client_id and offline scopes", () => {
    const url = authorizeUrl({ client_id: "abc" }, "state1")
    expect(url).toContain("client_id=abc")
    expect(url).toContain("offline_access")
    expect(url).toContain("state=state1")
    expect(url).toContain("127.0.0.1")
  })
})

describe("matchCloudId", () => {
  const resources: AccessibleResource[] = [
    { id: "c1", url: "https://one.atlassian.net", name: "One", scopes: [] },
    { id: "c2", url: "https://two.atlassian.net/", name: "Two", scopes: [] },
  ]
  it("matches site URL", () => {
    expect(matchCloudId(resources, "https://two.atlassian.net")).toBe("c2")
  })
  it("falls back to first", () => {
    expect(matchCloudId(resources, "https://missing.atlassian.net")).toBe("c1")
  })
})
