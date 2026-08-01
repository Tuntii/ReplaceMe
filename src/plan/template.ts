import type { Ticket } from "../domain/types.js"

export function renderPlan(t: Ticket): string {
  return `# ${t.key} — ${t.summary}

> ${t.url} (status: ${t.status})

## Ticket

${t.description || "_no description_"}

## Plan

<!-- Edit before approving. The worker follows this file literally. -->

- [ ] step 1

## Constraints

- Branch: replaceme/${t.key} — commit only, never push or merge
- Stay inside the worktree; smallest change that closes the ticket
- Run the project's tests before finishing
`
}
