import { describe, expect, it } from "vitest"
import { bodyToText } from "./adf.js"
import { parseCommand } from "../bot/protocol.js"

describe("bodyToText", () => {
  it("passes plain strings", () => {
    expect(bodyToText("rm plan")).toBe("rm plan")
  })

  it("flattens ADF docs", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "rm plan" }],
        },
      ],
    }
    expect(bodyToText(adf)).toBe("rm plan")
    expect(parseCommand(bodyToText(adf))).toBe("plan")
  })
})
