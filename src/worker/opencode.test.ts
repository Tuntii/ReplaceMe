import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const spawnMock = vi.fn()
vi.mock("node:child_process", () => ({
  spawn: (...args: unknown[]) => spawnMock(...args),
}))

// import after mock
const { runOpencode, WorkerError } = await import("./opencode.js")

let tmp: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replaceme-oc-run-"))
  spawnMock.mockReset()
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

function mockChild(exitCode: number) {
  const handlers: Record<string, Array<(...a: unknown[]) => void>> = {}
  const child = {
    stdout: { pipe: vi.fn() },
    stderr: { pipe: vi.fn() },
    on: (ev: string, cb: (...a: unknown[]) => void) => {
      ;(handlers[ev] ??= []).push(cb)
      return child
    },
  }
  spawnMock.mockImplementation(() => {
    queueMicrotask(() => {
      for (const cb of handlers.close ?? []) cb(exitCode)
    })
    return child
  })
  return child
}

describe("runOpencode", () => {
  it("passes -m when model is set", async () => {
    mockChild(0)
    const log = path.join(tmp, "run.log")
    await runOpencode("opencode", tmp, "do the thing", log, { model: "xai/grok-4.5" })
    expect(spawnMock).toHaveBeenCalledWith(
      "opencode",
      ["run", "--auto", "--dir", tmp, "-m", "xai/grok-4.5", "do the thing"],
      expect.any(Object),
    )
  })

  it("omits -m when model empty", async () => {
    mockChild(0)
    const log = path.join(tmp, "run.log")
    await runOpencode("opencode", tmp, "hi", log)
    expect(spawnMock).toHaveBeenCalledWith(
      "opencode",
      ["run", "--auto", "--dir", tmp, "hi"],
      expect.any(Object),
    )
  })

  it("rejects non-zero exit", async () => {
    mockChild(2)
    await expect(runOpencode("opencode", tmp, "x", path.join(tmp, "e.log"))).rejects.toBeInstanceOf(
      WorkerError,
    )
  })
})
