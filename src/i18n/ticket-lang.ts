/**
 * Infer reply language from the ticket text.
 * Used so plans/comments match the human's language (TR tickets → TR bot).
 */
export type TicketLang = "tr" | "en"

const TR_CHARS = /[çğıöşüÇĞİÖŞÜ]/
const TR_WORDS =
  /\b(ve|ile|için|olan|olarak|yapılacak|yapılmalı|ekle|eklenecek|düzelt|geliştir|sayfa|görev|açıklama|lütfen|bugün|yarın|başlangıç|bitiş|etiket|kategori)\b/i

/** Score Turkish-ness of free text; higher → more likely TR. */
export function turkishScore(text: string): number {
  const t = text.trim()
  if (!t) return 0
  let score = 0
  if (TR_CHARS.test(t)) score += 3
  const words = t.match(TR_WORDS)
  if (words) score += Math.min(words.length, 4)
  // Latin-only English tickets rarely hit these
  if (/\b(the|and|with|for|should|implement|fix|add)\b/i.test(t)) score -= 1
  return score
}

export function detectTicketLang(input: {
  summary?: string
  description?: string
}): TicketLang {
  const blob = `${input.summary ?? ""}\n${input.description ?? ""}`
  return turkishScore(blob) >= 2 ? "tr" : "en"
}
