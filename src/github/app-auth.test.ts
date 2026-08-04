import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createAppJwt,
  createInstallationToken,
  listInstallationRepos,
  writePrivateKeyPem,
} from "./app-auth.js"

function generateTestPem(): string {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 })
  return privateKey.export({ type: "pkcs8", format: "pem" }).toString()
}

let tmp: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-ghapp-"))
  process.env.REPLACEME_HOME = tmp
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
  delete process.env.REPLACEME_HOME
  vi.unstubAllGlobals()
})

describe("createAppJwt", () => {
  it("produces three RS256 segments", () => {
    const pem = generateTestPem()
    const jwt = createAppJwt("12345", pem)
    const parts = jwt.split(".")
    expect(parts).toHaveLength(3)
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString())
    expect(payload.iss).toBe("12345")
    expect(payload.exp).toBeGreaterThan(payload.iat)
  })
})

describe("writePrivateKeyPem", () => {
  it("writes 0600-ish file", () => {
    const pem = generateTestPem()
    const p = path.join(tmp, "k.pem")
    writePrivateKeyPem(p, pem)
    expect(fs.readFileSync(p, "utf8")).toContain("PRIVATE KEY")
  })
})

describe("createInstallationToken", () => {
  it("POSTs with app JWT and returns token", async () => {
    const pem = generateTestPem()
    const keyPath = path.join(tmp, "app.pem")
    writePrivateKeyPem(keyPath, pem)

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        expect(String(url)).toContain("/app/installations/99/access_tokens")
        expect(String(init?.headers && (init.headers as Record<string, string>).authorization)).toMatch(
          /^Bearer ey/,
        )
        return new Response(JSON.stringify({ token: "ghs_test", expires_at: "2099-01-01T00:00:00Z" }), {
          status: 201,
        })
      }),
    )

    const tok = await createInstallationToken({
      app_id: "1",
      installation_id: "99",
      private_key_path: keyPath,
    })
    expect(tok.token).toBe("ghs_test")
  })
})

describe("listInstallationRepos", () => {
  it("parses repo names", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ repositories: [{ full_name: "acme/app" }, { full_name: "acme/lib" }] }),
          { status: 200 },
        ),
      ),
    )
    const repos = await listInstallationRepos("ghs_x")
    expect(repos.map((r) => r.full_name)).toEqual(["acme/app", "acme/lib"])
  })
})
