import { describe, expect, it } from "vitest"
import { botReply, isBotMessage, parseCommand } from "./protocol.js"

describe("parseCommand", () => {
  it("parses bare rpm commands", () => {
    expect(parseCommand("rpm plan")).toMatchObject({ verb: "plan", rest: "", legacyRm: false })
    expect(parseCommand("rpm approve")).toMatchObject({ verb: "approve", rest: "" })
    expect(parseCommand("RPM REJECT")).toMatchObject({ verb: "reject", rest: "" })
    expect(parseCommand("rpm status")).toMatchObject({ verb: "status", rest: "" })
    expect(parseCommand("rpm resume")).toMatchObject({ verb: "resume", rest: "" })
    expect(parseCommand("rpm stop")).toMatchObject({ verb: "stop", rest: "" })
    expect(parseCommand("rpm help")).toMatchObject({ verb: "help", rest: "" })
  })

  it("parses rpm config with args", () => {
    expect(parseCommand("rpm config")).toMatchObject({ verb: "config", rest: "" })
    expect(parseCommand("rpm config model xai/grok-4.5")).toMatchObject({
      verb: "config",
      rest: "model xai/grok-4.5",
    })
    expect(parseCommand("rpm config plan_ai on")).toMatchObject({
      verb: "config",
      rest: "plan_ai on",
    })
  })

  it("accepts @rpm and replaceme prefixes", () => {
    expect(parseCommand("@rpm plan")).toMatchObject({ verb: "plan", rest: "" })
    expect(parseCommand("replaceme approve")).toMatchObject({ verb: "approve", rest: "" })
  })

  it("still accepts legacy rm prefix but flags deprecation", () => {
    expect(parseCommand("rm plan")).toMatchObject({ verb: "plan", rest: "", legacyRm: true })
  })

  it("finds command among other lines", () => {
    expect(parseCommand("hey\nrpm plan\nthanks")).toMatchObject({ verb: "plan", rest: "" })
  })

  it("ignores bot replies", () => {
    expect(parseCommand(botReply("plan ready"))).toBeUndefined()
    expect(parseCommand("[replaceme] done")).toBeUndefined()
  })

  it("ignores non-commands", () => {
    expect(parseCommand("please fix the bug")).toBeUndefined()
    expect(parseCommand("rpm unknown")).toBeUndefined()
  })
})

describe("isBotMessage", () => {
  it("detects tag", () => {
    expect(isBotMessage("[replaceme] hi")).toBe(true)
    expect(isBotMessage("  [replaceme] hi")).toBe(true)
    expect(isBotMessage("rpm plan")).toBe(false)
  })
})
