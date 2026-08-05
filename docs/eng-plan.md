# ReplaceMe — Engineering Plan (post `/plan-eng-review`)

**Date:** 2026-07-29  
**Status:** partially superseded (2026-08-05 re-plan)  
**Mode:** was SCOPE_REDUCED; company multi-repo spine now active  
**Source design:** `docs/design-office-hours.md` (repo)  
**Language:** TypeScript (Node 22+)

> **2026-08-05 re-plan:** Product SoT is `docs/bot-lifecycle.md` + session plan  
> “şirket v1: multi-repo allowlist + bot identity + setup sade”.  
> Sections below that say “one repo only” or `rm …` are **historical**.  
> Commands: **`rpm …`**. Workspace: `github_repos` allowlist + hard discovery filter.

---

## Goal (v0 ship) — historical solo wedge

Originally: solo dogfood on **one Jira Cloud project + one git repo**.  
**Current goal (company v1):** one Jira project + **allowlisted multi-repo**, ticket may touch 1..N repos.

**Primary UX (locked 2026-08-04, prefix 2026-08-05):** Jira comments only. No daily terminal.
User comments on an issue; a silent local daemon polls, runs the FSM, and replies on the same issue.

```
# once: bot Jira + bot GitHub identity (see docs/bot-lifecycle.md)
replaceme setup
replaceme serve

# daily:
# 1) Assign Jira issue to the bot (like a human teammate)
# 2) Bot auto-plans (or human comments rpm plan)
# 3) Human comments:
rpm approve    → implement → test → PR(s) → human-style review → Jira In Review
rpm reject | rpm status | rpm resume | rpm stop
```

WIP lock = **1**. Merge stays human. Spec: `docs/bot-lifecycle.md`.

---

## What already exists (reuse, don't rebuild)

| Capability | Existing | ReplaceMe does |
|------------|----------|----------------|
| Coding agent | OpenCode `run --auto`, `--dir`, `--format json` (1.18.x) | Spawn worker, parse exit/json |
| PR create | `gh pr create` | Shell adapter |
| Git branches | `git worktree` | Per-run isolation |
| Jira REST | Atlassian Cloud REST v3 | Thin `fetch` + zod (no heavy SDK) |
| Secrets UX | OS keychain | `keytar` / `@napi-rs/keyring` |
| Issue tracking UI | Jira | Read + transition + comment only |

---

## NOT in scope (v0)

| Item | Why deferred |
|------|----------------|
| TUI board | Jira is the board; TUI optional later |
| Jira webhooks / Forge app | Poll is enough for solo; webhook later |
| WIP > 1 | Cost + complexity |
| `opencode serve` attach pool | Cold start OK for solo |
| Linear / GH Issues trackers | Jira first |
| Auto-merge / deploy | Product gate |
| Jira Data Center / OAuth install dance | API token + keychain first; OAuth later |
| Multi-repo / monorepo path map | **In progress (company v1)** — allowlist + discovery + multi-PR |
| Event-sourced store | Explicit FSM + JSON files enough |
| Full hexagonal ports boilerplate | Thin modules, not ceremony |
| npm binary multi-arch CI matrix polish | Minimal: `pnpm build` + GitHub Release later (dist deferred explicitly) |

**Distribution (explicit defer):** v0 = `pnpm link` / `npx tsx` local. Publish pipeline = Phase 0.5 after dogfood, not silent drop — track as T-dist.

---

## Architecture (reduced)

```
                    ~/.replaceme/
                    ├── config.toml      (non-secret)
                    ├── credentials      (keychain refs only)
                    └── runs/<KEY>.json  (FSM state)

┌──────────────┐     ┌─────────────────────────────────────────┐
│ Jira comment │────▶│  bot/serve poll loop                     │
│  (primary UX)│     │       │                                  │
└──────────────┘     │       ▼                                  │
                     │  bot/handlers → fsm.transition           │
┌──────────────┐     │       │                                  │
│ serve / auth │     │       ▼                                  │
│ (setup only) │     │  domain types (Ticket, Plan, Run, PRRef) │
└──────────────┘     │       │                                  │
         ┌───────────┼───────┼───────────┬────────────┐         │
         ▼           ▼       ▼           ▼            ▼         │
      jira/*      git/*   worker/*    store/*      plan/*       │
      REST        worktree opencode   JSON files   template+    │
      comments    push     run --auto  cursor       LLM pass     │
      transition  gh pr                                         │
└───────────────────────────────────────────────────────────────┘
```

### Module layout

```
replaceme/
  package.json
  src/
    cli/index.ts          # auth + serve (+ debug commands)
    bot/protocol.ts       # parse rm commands, bot reply tags
    bot/handlers.ts       # comment → FSM / orchestrate
    bot/serve.ts          # poll loop
    bot/cursor.ts         # last-seen comment ids
    domain/types.ts
    domain/policy.ts      # rank, WIP=1
    fsm/machine.ts        # states + legal transitions + resume
    store/runs.ts
    jira/client.ts
    jira/map.ts           # status name config
    git/worktree.ts
    git/gh.ts
    worker/opencode.ts
    plan/template.ts
    plan/generate.ts
    secrets/keychain.ts
    config/load.ts
  fixtures/jira/
  tests/
```

### Run FSM

```
                    ┌──────────────┐
                    │   synced     │◀── sync upserts ticket snapshot
                    └──────┬───────┘
                           │ plan
                           ▼
                    ┌──────────────┐
              ┌────▶│  planning    │──fail──▶ failed
              │     └──────┬───────┘
              │            │ plan_ready
              │            ▼
              │     ┌──────────────────┐
              │     │ awaiting_approval│◀── human edits plan file OK
              │     └────────┬─────────┘
              │         approve│    reject → cancelled
              │              ▼
              │     ┌──────────────┐
              │     │   approved   │
              │     └──────┬───────┘
              │            │ run / resume
              │            ▼
              │     ┌──────────────┐     worker crash
              │     │running_worker│───────────────▶ failed
              │     └──────┬───────┘                 (resume retries)
              │            │ worker_ok
              │            ▼
              │     ┌──────────────┐
              │     │   pushing    │──fail──▶ failed
              │     └──────┬───────┘
              │            │ pushed
              │            ▼
              │     ┌──────────────┐
              │     │   pr_open    │  (idempotent: existing PR URL)
              │     └──────┬───────┘
              │            │ jira_update
              │            ▼
              │     ┌──────────────┐
              └─────│ jira_updated │ = terminal success
                    └──────────────┘
```

**Inline diagram home:** `src/fsm/machine.ts` header comment (keep in sync).

### Data flow (happy path)

```
Jira issue ──sync──▶ runs/KEY.json (ticket snapshot)
                         │
                    plan template + opencode plan pass
                         │
                    plans/KEY.md  (human edits)
                         │ approve
                    git worktree add .replaceme-wt/KEY -b replaceme/KEY
                         │
                    opencode run --auto --dir wt --format json <prompt>
                         │
                    git -C wt push -u origin HEAD
                    gh pr create --head replaceme/KEY
                         │
                    Jira transition + comment(PR url)
```

### Security

- Tokens **only** in OS keychain (`jira_api_token`, `github` via `gh` auth preferred; optional GH token keychain).
- `config.toml`: site URL, email, project keys, default repo path, status map, opencode binary path, model optional.
- Run logs: redact `Authorization`, tokens; do not ship issue bodies remotely.
- `--auto` is dangerous: document; optional path allowlist in plan JSON later.

### Failure modes (production)

| Failure | Test | Handling | User sees |
|---------|------|----------|-----------|
| Jira 401/403 | mock 401 | fail state + message | "auth failed, fix keychain" |
| Jira status name missing | fixture workflow | clear config error | "map 'In Review' in config" |
| Worktree exists dirty | unit | refuse or `--force-reset` flag | explicit error |
| OpenCode non-zero exit | mock spawn | `failed` + log path; resume | "worker failed, see log" |
| OpenCode OK, no commits | check `git status`/`log` | fail before push | "no changes produced" |
| Push rejected | mock | failed | stderr |
| PR already exists | `gh pr view` | idempotent success | reuse URL |
| Jira comment OK, transition fail | partial | stay `pr_open`, resume jira step | "PR open; jira transition failed" |
| Second `run` while WIP | lock file | reject | "WIP=1, finish KEY first" |
| Keychain empty | unit | fail fast on sync | "run replaceme auth" |

**Critical gaps closed by plan:** partial jira after PR (`resume`); idempotent PR; WIP lock.  
No silent success without PR URL in state.

---

## Decisions locked in eng review

| # | Decision | Choice |
|---|----------|--------|
| S0 | Scope | Minimal vertical slice (not full daemon design) |
| A1 | Language | TypeScript |
| A2 | Worker | `opencode run --auto` per ticket |
| A3 | Isolation | `git worktree` per run |
| A4 | Resilience | Explicit FSM + `resume` |
| A5 | Secrets | OS keychain |
| Q1 | Modules | `cli/domain/jira/git/worker/store/fsm/plan` |
| Q2 | PR | `gh` CLI |
| Q3 | Planner | Template + optional OpenCode plan pass |
| P1 | Concurrency | WIP=1 global lock |

---

## Test plan + coverage diagram

**Framework:** vitest + tsx. No E2E Jira in CI (fixtures). Optional manual dogfood script.

```
CLI entry
  │
  ├─ sync ──▶ jira.client.listMine ──┬─ 200 + issues ──▶ store upsert     [unit ★★★]
  │                                  ├─ 401 ──▶ AuthError                 [unit ★★★]
  │                                  └─ network ──▶ retry?/fail           [unit ★★]
  │
  ├─ next ──▶ policy.rank(tickets) ──▶ pick first open                    [unit ★★★]
  │              empty sprint ──▶ message                                 [unit ★★]
  │
  ├─ plan ──▶ template.render ──▶ optional worker.planPass ──▶ write md   [unit ★★]
  │              [→EVAL] plan schema valid on 3 fixtures                  [eval ★★]
  │
  ├─ approve ──▶ fsm: awaiting_approval → approved                        [unit ★★★]
  │              wrong state ──▶ error                                    [unit ★★★]
  │
  ├─ run ──▶ lock WIP ──▶ worktree ──▶ worker ──▶ push ──▶ gh ──▶ jira
  │    │         │           │          │         │        │       │
  │    │         lock held   exists     exit≠0    no diff  exists  transition map
  │    │         [★★★]       [★★★]      [★★★]     [★★★]    [★★★]   [★★★]
  │    └─ [→E2E dogfood] real Jira+repo once (manual checklist)
  │
  └─ resume ──▶ from failed/pr_open mid-state                             [unit ★★★]
```

User flows:
1. First-time auth → sync → plan → approve → run → PR link printed  
2. Crash mid-worker → resume  
3. Double run → WIP error  
4. Re-run after PR → idempotent  

---

## Implementation Tasks

- [x] **T1 (P1, human: ~1h / CC: ~10min)** — scaffold — package.json, tsconfig, vitest, bin `replaceme`
  - Surfaced by: scope reduction + TS decision
  - Files: `package.json`, `tsconfig.json`, `src/cli/index.ts`
  - Verify: `pnpm test` empty pass; `replaceme --help`

- [x] **T2 (P1, human: ~2h / CC: ~20min)** — domain + FSM — types, legal transitions, resume
  - Surfaced by: A4 FSM
  - Files: `src/domain/*`, `src/fsm/machine.ts`, `src/fsm/machine.test.ts`
  - Verify: vitest all transitions + illegal rejected

- [x] **T3 (P1, human: ~1h / CC: ~15min)** — store + WIP lock — JSON runs + lockfile
  - Surfaced by: WIP=1, resume
  - Files: `src/store/runs.ts`, `src/store/lock.ts`
  - Verify: concurrent lock test

- [x] **T4 (P1, human: ~2h / CC: ~25min)** — secrets + config — keychain + config.toml
  - Surfaced by: A5 keychain
  - Files: `src/secrets/keychain.ts`, `src/config/load.ts`, `replaceme auth`
  - Verify: mock keychain; reject missing token

- [x] **T5 (P1, human: ~3h / CC: ~30min)** — Jira client — list assigned/sprint, get issue, comment, transition
  - Surfaced by: wedge Jira first
  - Files: `src/jira/*`, `fixtures/jira/*`
  - Verify: MSW or undici mock fixtures

- [x] **T6 (P1, human: ~2h / CC: ~20min)** — git worktree + gh
  - Surfaced by: A3, Q2
  - Files: `src/git/worktree.ts`, `src/git/gh.ts`
  - Verify: temp git repo integration test

- [x] **T7 (P1, human: ~2h / CC: ~25min)** — OpenCode worker adapter
  - Surfaced by: A2
  - Files: `src/worker/opencode.ts`
  - Verify: mock child_process; prompt includes plan path + KEY

- [x] **T8 (P1, human: ~2h / CC: ~20min)** — plan template + generate + approve CLI
  - Surfaced by: Q3
  - Files: `src/plan/*`, CLI commands
  - Verify: fixture ticket → plan.md; approve FSM

- [x] **T9 (P1, human: ~3h / CC: ~30min)** — `run` + `resume` orchestration
  - Surfaced by: full path + failure modes
  - Files: `src/cli/run.ts`, orchestration service
  - Verify: end-to-end mock (all adapters fake) happy + mid-fail resume

- [x] **T10 (P1, human: ~1h / CC: ~10min)** — `sync` `next` `standup` + README threat model
  - Surfaced by: v0.1 CLI list
  - Files: CLI, `README.md`
  - Verify: standup renders from run history

- [x] **T11 (P2, human: ~1h / CC: ~15min)** — distribution stub — `pnpm build` (tsup), note Release later
  - Surfaced by: distribution check defer
  - Files: `tsup.config.ts`, README install
  - Verify: `node dist/cli.js --help`

- [x] **T12 (P0, 2026-08-04)** — Jira comment bot primary UX
  - Surfaced by: product lock (no daily terminal)
  - Files: `src/bot/*`, `jira/client` comments, `replaceme serve`, README/eng-plan
  - Verify: protocol/handler/serve unit tests; `rm approve` = plan gate + run

---

## TODOS (deferred, captured)

1. **Jira webhooks / Forge app** — replace poll; richer in-issue UI.  
2. **TUI** — optional; Jira is primary surface.  
3. **Multi-repo / monorepo mapping** — config map Jira project/component → path; depends on single-repo dogfood.  
4. **Distribution** — GitHub Actions release binaries/npm publish after dogfood.  
5. **WIP=N + opencode serve pool** — only if cold start or throughput hurts.  
6. **OAuth Jira** — if API token UX blocks others.

---

## Parallelization

| Step | Modules | Depends on |
|------|---------|------------|
| Scaffold | root | — |
| FSM+domain+store | domain/, fsm/, store/ | scaffold |
| Jira client | jira/ | scaffold |
| Git+gh | git/ | scaffold |
| Worker | worker/ | scaffold |
| Plan | plan/ | domain |
| CLI wire run/resume | cli/ | all above |
| README | — | CLI |

```
Lane A: scaffold → FSM+store → plan
Lane B: scaffold → jira          (parallel after scaffold)
Lane C: scaffold → git           (parallel)
Lane D: scaffold → worker        (parallel)
Then: CLI orchestration (needs A+B+C+D)
```

Conflict flag: `cli/` only after adapters stable.

---

## Lake score

Complete options chosen: language TS, FSM+resume, worktree, keychain, WIP=1, template+plan pass, module layout, gh CLI.  
Shortcuts rejected: linear no-resume, plain config secrets, unlimited parallel.  
**Lake: 8/8 complete-leaning on load-bearing calls.**

---

## GSTACK REVIEW REPORT

```
## GSTACK REVIEW REPORT

- Step 0: Scope Challenge — scope reduced per recommendation (minimal vertical slice)
- Architecture Review: 5 issues decided (lang, worker, worktree, FSM, secrets)
- Code Quality Review: 2 issues decided (modules, gh)
- Test Review: diagram produced, 0 untracked critical gaps (partial jira/resume covered)
- Performance Review: 1 issue decided (WIP=1)
- NOT in scope: written
- What already exists: written
- TODOS.md updates: 2 added (TUI, multi-repo) + dist/OAuth/WIP-N listed
- Failure modes: 0 critical gaps unflagged
- Outside voice: skipped (no codex run this session)
- Parallelization: 4 lanes after scaffold, then sequential CLI
- Lake Score: 8/8 complete-leaning
- Unresolved decisions: 0
- Status: clean (SCOPE_REDUCED)
```

---

## Next command

```bash
mkdir -p ~/Projeler/ReplaceMe && cd ~/Projeler/ReplaceMe
# implement T1…
```

Or say **scaffold** and implement T1–T3 in-repo.
