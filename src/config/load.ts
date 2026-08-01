import fs from "node:fs"
import path from "node:path"
import { parse } from "smol-toml"
import { z } from "zod"
import { home } from "../store/runs.js"

const ConfigZ = z.object({
  site: z.string().url(),
  email: z.string().email(),
  project: z.string(),
  repo: z.string(),
  base_branch: z.string().default("main"),
  opencode_bin: z.string().default("opencode"),
  status: z.object({
    in_review: z.string().default("In Review"),
  }).default({ in_review: "In Review" }),
})

export type Config = z.infer<typeof ConfigZ>

const SAMPLE = `site = "https://yoursite.atlassian.net"
email = "you@example.com"
project = "AB"
repo = "/absolute/path/to/repo"
# base_branch = "main"
# opencode_bin = "opencode"
# [status]
# in_review = "In Review"
`

export function configPath(): string {
  return path.join(home(), "config.toml")
}

export function loadConfig(): Config {
  const file = configPath()
  if (!fs.existsSync(file)) {
    throw new Error(`missing ${file} — create it:\n\n${SAMPLE}`)
  }
  const parsed = ConfigZ.safeParse(parse(fs.readFileSync(file, "utf8")))
  if (!parsed.success) {
    throw new Error(`invalid ${file}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`)
  }
  return parsed.data
}
