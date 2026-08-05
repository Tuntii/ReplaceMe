import { describe, expect, it } from "vitest"
import { detectTicketLang, turkishScore } from "./ticket-lang.js"

describe("detectTicketLang", () => {
  it("detects Turkish tickets", () => {
    expect(
      detectTicketLang({
        summary: "Landing sayfası ekle",
        description: "Hero ve CTA ile güzel bir sayfa yapılacak",
      }),
    ).toBe("tr")
    expect(turkishScore("görev için açıklama ekle")).toBeGreaterThanOrEqual(2)
  })

  it("detects English tickets", () => {
    expect(
      detectTicketLang({
        summary: "Fix the login redirect",
        description: "Users should land on /home after auth",
      }),
    ).toBe("en")
  })
})
