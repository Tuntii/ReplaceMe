/**
 * Official ReplaceMe GitHub App (public).
 * End users **install** this app — they must not create their own.
 * Private key stays with the app operator (env / ~/.replaceme), never in git.
 */
export const OFFICIAL_GITHUB_APP = {
  app_id: "4486906",
  client_id: "Iv23liyhZlT7wVeCuEVR",
  app_slug: "replacemebott",
  name: "replacemebott",
  html_url: "https://github.com/apps/replacemebott",
  /** User clicks this to install on their account/org */
  install_url: "https://github.com/apps/replacemebott/installations/new",
  /** App settings (owner only) */
  settings_url: "https://github.com/settings/apps/replacemebott",
} as const

export function officialInstallUrl(opts?: { targetRepo?: string }): string {
  // GitHub supports state / suggested target via query in some flows; base install is enough
  void opts
  return OFFICIAL_GITHUB_APP.install_url
}
