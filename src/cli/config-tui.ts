import { spawnSync } from "node:child_process"
import {
  configPath,
  loadConfig,
  patchConfig,
  tryLoadConfig,
  type Config,
} from "../config/load.js"
import {
  hasOpencodeCredentials,
  listOpencodeCredentials,
  listOpencodeModels,
  opencodeAuthPath,
  runOpencodeAuthLogin,
} from "../worker/opencode-auth.js"
import {
  ask,
  banner,
  choose,
  createRl,
  ok,
  tip,
  warn,
  yn,
  type Rl,
} from "./prompt.js"

function onOff(b: boolean): string {
  return b ? "on" : "off"
}

function printSnapshot(cfg: Config): void {
  const model = cfg.opencode_model?.trim() || "(OpenCode default)"
  console.log("")
  console.log("  Current config")
  console.log("  " + "·".repeat(40))
  console.log(`  model        ${model}`)
  console.log(`  plan_ai      ${onOff(cfg.plan_ai)}`)
  console.log(`  auto_plan    ${onOff(cfg.auto_plan_on_assign)}`)
  console.log(`  tests        ${onOff(cfg.run_tests)}`)
  console.log(`  review       ${onOff(cfg.auto_review)}`)
  console.log(`  poll         ${cfg.poll_interval_sec}s`)
  console.log(`  opencode     ${cfg.opencode_bin}`)
  console.log(`  project      ${cfg.project}`)
  console.log(`  github_repo  ${cfg.github_repo ?? "(not set)"}`)
  console.log(`  workspace    ${cfg.repo}`)
  console.log(`  file         ${configPath()}`)
  console.log("")
}

async function toggleBool(
  rl: Rl,
  label: string,
  current: boolean,
  apply: (v: boolean) => Config,
): Promise<Config> {
  const choice = await choose(
    rl,
    `${label} (currently ${onOff(current)})`,
    [
      { id: "on", label: "on", hint: current ? "current" : "" },
      { id: "off", label: "off", hint: !current ? "current" : "" },
    ],
    current ? "on" : "off",
  )
  const cfg = apply(choice === "on")
  ok(`${label} → ${onOff(choice === "on")}`)
  return cfg
}

async function editModel(rl: Rl, cfg: Config): Promise<Config> {
  const creds = listOpencodeCredentials()
  const providers = creds.map((c) => c.provider)
  if (creds.length === 0) {
    warn("no OpenCode credentials — run OpenCode login from this menu first")
  } else {
    tip(`providers: ${creds.map((c) => c.provider).join(", ")}`)
  }

  const models = listOpencodeModels(cfg.opencode_bin, {
    credentialProviders: providers.length ? providers : undefined,
  })

  const mode = await choose(
    rl,
    "Model",
    [
      {
        id: "keep",
        label: cfg.opencode_model ? `keep ${cfg.opencode_model}` : "keep OpenCode default",
        hint: "no change",
      },
      {
        id: "pick",
        label: "pick from list",
        hint: models.length ? `${models.length} available` : "may be empty",
      },
      { id: "type", label: "type provider/model", hint: "e.g. xai/grok-4.5" },
      { id: "clear", label: "clear pin (OpenCode default)", hint: "remove opencode_model" },
    ],
    cfg.opencode_model ? "keep" : models.length ? "pick" : "type",
  )

  if (mode === "keep") return cfg
  if (mode === "clear") {
    const next = patchConfig({ opencode_model: null })
    ok("model → OpenCode default")
    return next
  }
  if (mode === "pick" && models.length > 0) {
    const options = models.slice(0, 24).map((m) => ({
      id: m,
      label: m,
      hint: cfg.opencode_model === m ? "current" : "",
    }))
    const picked = await choose(rl, "Pick model", options, cfg.opencode_model ?? models[0]!)
    const next = patchConfig({ opencode_model: picked })
    ok(`model → ${picked}`)
    return next
  }

  const typed = await ask(rl, "Model (provider/model, empty = default)", {
    default: cfg.opencode_model ?? "",
    required: false,
  })
  const model = typed.trim()
  if (!model) {
    const next = patchConfig({ opencode_model: null })
    ok("model → OpenCode default")
    return next
  }
  const next = patchConfig({ opencode_model: model })
  ok(`model → ${model}`)
  return next
}

async function editGithubRepo(rl: Rl, cfg: Config): Promise<Config> {
  const { ensureWorkspace, managedRepoPath, parseGithubRepo } = await import("../git/workspace.js")
  tip("Source of truth is GitHub owner/name — not a random folder path.")
  tip("Local clone lives under ~/.replaceme/repos/<owner>/<name>")
  const raw = await ask(rl, "GitHub repository (owner/name)", {
    default: cfg.github_repo ?? "",
    required: true,
  })
  let full: string
  try {
    full = parseGithubRepo(raw).full
  } catch (e) {
    warn(String(e instanceof Error ? e.message : e))
    return cfg
  }
  const local = managedRepoPath(full)
  let token: string | undefined
  if (cfg.github.auth === "app" && cfg.github.installation_id) {
    try {
      const { getInstallationAccessToken } = await import("../github/runtime.js")
      token = await getInstallationAccessToken(cfg)
    } catch {
      /* public clone */
    }
  }
  try {
    const next = patchConfig({ github_repo: full, repo: local })
    const ws = ensureWorkspace(next, { token })
    ok(ws.cloned ? `cloned ${full} → ${ws.path}` : `workspace ${ws.path}`)
    return patchConfig({ github_repo: full, repo: ws.path })
  } catch (e) {
    warn(String(e instanceof Error ? e.message : e))
    return patchConfig({ github_repo: full, repo: local })
  }
}

async function editPoll(rl: Rl, cfg: Config): Promise<Config> {
  const raw = await ask(rl, "Poll interval (seconds, min 5)", {
    default: String(cfg.poll_interval_sec),
  })
  const n = Number.parseInt(raw, 10)
  if (!Number.isFinite(n) || n < 5) {
    warn("invalid — keep current")
    return cfg
  }
  const next = patchConfig({ poll_interval_sec: n })
  ok(`poll → ${n}s`)
  return next
}

async function openCodeLogin(cfg: Config): Promise<void> {
  tip(`credentials file: ${opencodeAuthPath()}`)
  const r = runOpencodeAuthLogin(cfg.opencode_bin)
  if (r.ok) {
    ok(r.detail)
    const creds = listOpencodeCredentials()
    if (creds.length) ok(`providers: ${creds.map((c) => `${c.provider}(${c.type})`).join(", ")}`)
  } else {
    warn(r.detail)
  }
}

/**
 * Interactive config TUI — full control without Jira comments.
 * Also supports non-interactive: `replaceme config show|model|…`
 */
export async function runConfigTui(argv: string[] = []): Promise<void> {
  // Non-interactive shortcuts
  if (argv.length > 0) {
    await runConfigCli(argv)
    return
  }

  if (!tryLoadConfig()) {
    warn(`no config at ${configPath()} — run \`replaceme setup\` first`)
    process.exitCode = 1
    return
  }

  const rl = createRl()
  try {
    banner("ReplaceMe config", [
      "Interactive control panel for runtime knobs.",
      "Changes write ~/.replaceme/config.toml — serve picks them up next tick.",
      "",
      "Jira still works too: rpm config model …",
    ])

    let cfg = loadConfig()
    for (;;) {
      printSnapshot(cfg)
      if (!hasOpencodeCredentials()) {
        warn("OpenCode has no provider credentials — pick “OpenCode login”")
      }

      tip("↑↓ move · enter select · Ctrl+C cancel")
      const action = await choose(rl, "What do you want to change?", [
        { id: "model", label: "Model", hint: "opencode_model / -m" },
        { id: "github_repo", label: "GitHub repo", hint: "owner/name → managed clone" },
        { id: "plan_ai", label: "Plan AI", hint: "refine plan with OpenCode" },
        { id: "auto_plan", label: "Auto-plan on assign", hint: "draft plan when ticket assigned" },
        { id: "tests", label: "Run tests", hint: "before push" },
        { id: "review", label: "Auto PR review", hint: "comment review after PR" },
        { id: "poll", label: "Poll interval", hint: "serve loop seconds" },
        { id: "login", label: "OpenCode login", hint: "opencode auth login" },
        { id: "doctor", label: "Show doctor", hint: "quick health" },
        { id: "path", label: "Open config path", hint: configPath() },
        { id: "quit", label: "Done", hint: "exit" },
      ])

      if (action === "quit") {
        ok("config saved")
        break
      }
      if (action === "model") {
        cfg = await editModel(rl, cfg)
        continue
      }
      if (action === "github_repo") {
        cfg = await editGithubRepo(rl, cfg)
        continue
      }
      if (action === "plan_ai") {
        cfg = await toggleBool(rl, "plan_ai", cfg.plan_ai, (v) => patchConfig({ plan_ai: v }))
        continue
      }
      if (action === "auto_plan") {
        cfg = await toggleBool(rl, "auto_plan", cfg.auto_plan_on_assign, (v) =>
          patchConfig({ auto_plan_on_assign: v }),
        )
        continue
      }
      if (action === "tests") {
        cfg = await toggleBool(rl, "tests", cfg.run_tests, (v) => patchConfig({ run_tests: v }))
        continue
      }
      if (action === "review") {
        cfg = await toggleBool(rl, "review", cfg.auto_review, (v) => patchConfig({ auto_review: v }))
        continue
      }
      if (action === "poll") {
        cfg = await editPoll(rl, cfg)
        continue
      }
      if (action === "login") {
        await openCodeLogin(cfg)
        continue
      }
      if (action === "doctor") {
        const { printDoctor, runDoctor } = await import("./doctor.js")
        const { checks } = await runDoctor()
        printDoctor(checks)
        continue
      }
      if (action === "path") {
        tip(configPath())
        // best-effort open in editor
        const ed = process.env.EDITOR || process.env.VISUAL
        if (ed && (await yn(rl, `Open with ${ed}?`, false))) {
          spawnSync(ed, [configPath()], { stdio: "inherit" })
        }
        continue
      }
    }
  } finally {
    rl.close()
  }
}

function parseBoolArg(raw: string | undefined): boolean {
  const v = (raw ?? "").toLowerCase()
  if (["on", "true", "yes", "1"].includes(v)) return true
  if (["off", "false", "no", "0"].includes(v)) return false
  throw new Error(`expected on|off, got ${raw ?? "(empty)"}`)
}

/** Non-interactive: config show | model X | plan_ai on | … */
async function runConfigCli(argv: string[]): Promise<void> {
  if (!tryLoadConfig()) {
    throw new Error(`no config — run \`replaceme setup\` first`)
  }
  const sub = (argv[0] ?? "show").toLowerCase()
  const rest = argv.slice(1)

  if (sub === "show" || sub === "list" || sub === "get") {
    printSnapshot(loadConfig())
    return
  }
  if (sub === "model" || sub === "opencode_model") {
    const v = rest.join(" ").trim()
    if (!v || v === "clear" || v === "default") {
      patchConfig({ opencode_model: null })
      ok("model → OpenCode default")
      return
    }
    patchConfig({ opencode_model: v })
    ok(`model → ${v}`)
    return
  }
  if (sub === "plan_ai") {
    patchConfig({ plan_ai: parseBoolArg(rest[0]) })
    ok(`plan_ai → ${rest[0]}`)
    return
  }
  if (sub === "auto_plan" || sub === "auto_plan_on_assign") {
    patchConfig({ auto_plan_on_assign: parseBoolArg(rest[0]) })
    ok(`auto_plan → ${rest[0]}`)
    return
  }
  if (sub === "tests" || sub === "run_tests") {
    patchConfig({ run_tests: parseBoolArg(rest[0]) })
    ok(`tests → ${rest[0]}`)
    return
  }
  if (sub === "review" || sub === "auto_review") {
    patchConfig({ auto_review: parseBoolArg(rest[0]) })
    ok(`review → ${rest[0]}`)
    return
  }
  if (sub === "poll" || sub === "poll_interval_sec") {
    const n = Number.parseInt(rest[0] ?? "", 10)
    if (!Number.isFinite(n) || n < 5) throw new Error("poll must be ≥ 5")
    patchConfig({ poll_interval_sec: n })
    ok(`poll → ${n}s`)
    return
  }
  if (sub === "help" || sub === "-h") {
    process.stdout.write(`replaceme config — interactive TUI (no args)

Non-interactive:
  replaceme config show
  replaceme config model provider/model
  replaceme config model clear
  replaceme config plan_ai on|off
  replaceme config auto_plan on|off
  replaceme config tests on|off
  replaceme config review on|off
  replaceme config poll 15

Jira mirror:
  rpm config …
`)
    return
  }
  throw new Error(`unknown config subcommand: ${sub} — try \`replaceme config help\``)
}
