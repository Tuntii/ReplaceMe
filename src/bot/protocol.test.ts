import { describe, expect, it } from "vitest"
import { botReply, isBotMessage, parseCommand } from "./protocol.js"

describe("parseCommand", () => {
  it("parses bare rm commands", () => {
    expect(parseCommand("rm plan")).toBe("plan")
    expect(parseCommand("rm approve")).toBe("approve")
    expect(parseCommand("RM REJECT")).toBe("reject")
    expect(parseCommand("rm status")).toBe("status")
    expect(parseCommand("rm resume")).toBe("resume")
    expect(parseCommand("rm stop")).toBe("stop")
  })

  it("accepts @rm and replaceme prefixes", () => {
    expect(parseCommand("@rm plan")).toBe("plan")
    expect(parseCommand("replaceme approve")).toBe("approve")
  })

  it("finds command among other lines", () => {
    expect(parseCommand("hey\nrm plan\nthanks")).toBe("plan")
  })

  it("ignores bot replies", () => {
    expect(parseCommand(botReply("plan ready"))).toBeUndefined()
    expect(parseCommand("[replaceme] done")).toBeUndefined()
  })

  it("ignores non-commands", () => {
    expect(parseCommand("please fix the bug")).toBeUndefined()
    expect(parseCommand("rm unknown")).toBeUndefined()
  })
})

describe("isBotMessage", () => {
  it("detects tag", () => {
    expect(isBotMessage("[replaceme] hi")).toBe(true)
    expect(isBotMessage("  [replaceme] hi")).toBe(true)
    expect(isBotMessage("rm plan")).toBe(false)
  })
})
