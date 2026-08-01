import { TERMINAL_STATES, type Run } from "./types.js"

/** WIP=1: an in-flight run always wins; otherwise the top-ranked synced ticket. */
export function nextRun(runs: Run[]): Run | undefined {
  const inFlight = runs.find(
    (r) => r.state !== "synced" && !TERMINAL_STATES.includes(r.state),
  )
  if (inFlight) return inFlight
  return runs
    .filter((r) => r.state === "synced")
    .sort((a, b) => a.ticket.order - b.ticket.order)[0]
}
