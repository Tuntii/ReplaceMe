export interface JiraTransition {
  id: string
  name: string
  to?: { name?: string }
}

/** Match a workflow transition whose target status (or own name) equals the configured status, case-insensitively. */
export function matchTransition(transitions: JiraTransition[], statusName: string): JiraTransition | undefined {
  const want = statusName.toLowerCase()
  return (
    transitions.find((t) => t.to?.name?.toLowerCase() === want) ??
    transitions.find((t) => t.name.toLowerCase() === want)
  )
}
