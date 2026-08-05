import { describe, expect, it } from "vitest"
import { bodyToText } from "./adf.js"
import { parseCommand } from "../bot/protocol.js"

describe("bodyToText", () => {
  it("passes plain strings", () => {
    expect(bodyToText("rpm plan")).toBe("rpm plan")
  })

  it("flattens ADF docs", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "rpm plan" }],
        },
      ],
    }
    expect(bodyToText(adf)).toBe("rpm plan")
    expect(parseCommand(bodyToText(adf))).toMatchObject({ verb: "plan", rest: "" })
  })
})
