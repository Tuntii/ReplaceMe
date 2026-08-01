import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { newRun, type Ticket } from "../domain/types.js"
import { acquireLock, releaseLock, WipError } from "./lock.js"
import { listRuns, loadRun, saveRun } from "./runs.js"

const ticket = (key: string): Ticket => ({
  key,
  summary: "s",
  description: "",
  status: "To Do",
  url: `https://x/browse/${key}`,
  order: 0,
})

let tmp: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-test-"))
  process.env.REPLACEME_HOME = tmp
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
  delete process.env.REPLACEME_HOME
})

describe("runs store", () => {
  it("save/load roundtrip and list", () => {
    expect(loadRun("AB-1")).toBeUndefined()
    saveRun(newRun(ticket("AB-1")))
    saveRun(newRun(ticket("AB-2")))
    expect(loadRun("AB-1")?.state).toBe("synced")
    expect(listRuns().map((r) => r.key).sort()).toEqual(["AB-1", "AB-2"])
  })
})

describe("wip lock", () => {
  it("is reentrant for the same key, rejects a second key", () => {
    acquireLock("AB-1")
    acquireLock("AB-1")
    expect(() => acquireLock("AB-2")).toThrow(WipError)
    releaseLock("AB-1")
    acquireLock("AB-2")
    releaseLock("AB-2")
  })

  it("release for a different key is a no-op", () => {
    acquireLock("AB-1")
    releaseLock("AB-2")
    expect(() => acquireLock("AB-3")).toThrow(WipError)
    releaseLock("AB-1")
  })
})
