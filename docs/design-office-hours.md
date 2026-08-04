# ReplaceMe — Design Doc (Office Hours)

**Date:** 2026-07-29  
**Status:** superseded for execution by `20260729-eng-plan-replaceme.md` (SCOPE_REDUCED)  
**Mode:** open-source infra (orchestrator on OpenCode)  
**Name:** ReplaceMe (placeholder OK until launch)

---

## One-liner

**ReplaceMe** is an open-source **task lifecycle orchestrator**: it watches your Jira sprint, runs a human-gated plan, then drives **OpenCode** as the coding worker through implement → test → PR, and keeps Jira/Git in sync. You stop copy-pasting tickets into a chat.

---

## Problem

Solo (and small-team) developers already use OpenCode for coding, but the **work system** around it is still manual:

1. Open Jira → pick assigned ticket  
2. Paste into OpenCode  
3. Implement, hope context is enough  
4. Open PR by hand  
5. Transition ticket by hand  
6. Repeat; standup is memory + browser tabs  

Pain is not “can the model write code?” — it is **lifecycle glue**: selection, state, provenance, status, and the boring transitions between systems.

Status quo (stated): **manual Jira + OpenCode chat**. No durable glue.

---

## Who / wedge

| | |
|---|---|
| **Primary operator (v0)** | Solo dev (dogfood) |
| **Tracker (v0)** | Jira Cloud |
| **Coding core** | OpenCode as **worker** (spawn/API), not forked |
| **Product shape** | **Jira comment bot + silent daemon** (board-native; no daily terminal) |
| **Wedge loop** | **Sprint loop** (not single-ticket only) |
| **Human gate** | Approve **plan** once → autonomous through PR; **merge** stays human |

### Sprint loop (definition of done for wedge)

```
pull assigned/in-sprint issues
  → rank (priority + blockers + WIP policy)
  → for each next ticket (or until stop):
       gather context (issue + links + repo hints)
       draft plan
       WAIT human approve/edit plan
       OpenCode worker: implement + tests
       open PR
       Jira → In Progress / In Review (+ comment with PR URL)
  → standup / session summary (what moved, blocked, next)
```

---

## Non-goals (v0)

- Replacing Jira, GitHub, or OpenCode  
- Autonomous merge/deploy to production  
- Multi-tenant SaaS control plane  
- Full enterprise Jira (Data Center, every custom workflow) on day one  
- Being a general “AI employee” outside software delivery  

---

## Architecture (conceptual)

```
┌─────────────────────────────────────────────────────────┐
│  ReplaceMe Daemon                                         │
│  ┌─────────┐  ┌──────────────┐  ┌─────────────────────┐ │
│  │  TUI    │←→│  Orchestrator│←→│  Run store (local)  │ │
│  │ board   │  │  state machine│  │  plans, logs, IDs   │ │
│  └─────────┘  └──────┬───────┘  └─────────────────────┘ │
│         connectors   │                                   │
│    ┌─────┴─────┬─────┴──────┐                            │
│    ▼           ▼            ▼                            │
│  Jira Cloud   GitHub/Git   OpenCode worker               │
│  (issues,     (branch,PR)  (CLI/API session per ticket)  │
│   transitions)                                           │
└─────────────────────────────────────────────────────────┘
```

### Layers

1. **Domain** — `Ticket`, `Plan`, `Run`, `PRRef`, `Transition` (tracker-agnostic types)  
2. **Connectors** — `Tracker` (Jira first), `Vcs` (GitHub first), `Worker` (OpenCode)  
3. **Orchestrator** — sprint policy, WIP limits, gates, retries, idempotent transitions  
4. **Surfaces** — daemon (long-lived) + TUI; thin CLI for scripting (`replaceme status`, `replaceme approve`)  
5. **Store** — local SQLite/JSON under `~/.replaceme/` (privacy-first; no code phone-home)

### OpenCode integration contract (v0 intent)

- Prefer **non-fork**: invoke `opencode` with structured prompt + workspace path + session metadata  
- Capture: session id/link, exit status, artifacts paths  
- Worker interface so a second backend (e.g. other agent CLI) can plug in later  
- Never claim OpenCode internals as ReplaceMe IP; document version compatibility

### Human gate

- **Plan approval** is the one-way-ish product trust moment: scope, files, test plan, out-of-scope  
- After approve: code + PR + Jira comment/transition without further prompts (configurable)  
- **Merge** never automatic in default policy  

---

## Design alternatives considered

### A — OpenCode skill pack only
ReplaceMe as skills inside OpenCode.  
**Pros:** zero new runtime. **Cons:** weak daemon/TUI, weak multi-ticket state, hard sprint board UX.  
**Rejected for primary shape** (can still ship skills as thin client later).

### B — CLI-only `replaceme sprint` (no daemon)
**Pros:** fastest OSS onboarding. **Cons:** user said daily driver is daemon+TUI.  
**Use as phase-0** to dogfood orchestrator before TUI polish.

### C — Full SaaS control plane
**Pros:** team features. **Cons:** fights OSS/privacy and solo wedge. **Deferred.**

### Recommended path: **B then C-surface**
1. **Phase 0:** CLI + orchestrator + Jira + OpenCode + GitHub PR (vertical slice on one real sprint)  
2. **Phase 1:** daemon + TUI board (watch sprint, approve plans in-place, run list)  
3. **Phase 2:** more trackers, policies, team mode  

---

## v0.1 scope (shippable vertical slice)

Must work on **your** real Jira + one repo:

- [ ] Config: Jira site/email/token, project keys, OpenCode binary, default repo  
- [ ] `replaceme sync` — pull my sprint/assigned issues  
- [ ] `replaceme next` — pick next ticket under policy  
- [ ] `replaceme plan <KEY>` — draft plan to disk; `replaceme approve <KEY>`  
- [ ] `replaceme run <KEY>` — OpenCode worker → branch → PR → Jira update  
- [ ] `replaceme standup` — markdown summary of session  
- [ ] Local run log + idempotent “already has PR” handling  
- [ ] README: threat model (tokens), what is automated vs not  

TUI/daemon can land immediately after slice proves the loop, not before first green dogfood.

---

## Risks

| Risk | Mitigation |
|------|------------|
| Jira workflow variance | Config map status names; fail soft with clear error |
| OpenCode CLI API drift | Pin tested versions; worker adapter tests with fixtures |
| Runaway agent scope | Plan gate + path allowlist + max turn budget |
| Secret leakage in logs | Redact tokens; never log issue descriptions to remote |
| “Replace me” overpromise | Positioning: **orchestrates** lifecycle; human owns merge & product judgment |
| Name collision / joke name | Keep ReplaceMe until launch; check npm/crate/gh |

---

## Success metrics (dogfood)

- Time from “looking at board” → “PR open + Jira In Review” for a medium ticket  
- Number of manual Jira clicks per ticket (target: ~0 after plan approve)  
- Plan reject rate (too high = bad planner; too low = rubber-stamping)  
- You run it on a real sprint week without abandoning to pure chat  

---

## Open questions

1. Jira auth: API token vs OAuth (Cloud) for OSS install UX?  
2. Monorepo / multi-repo tickets: how does ticket → workspace mapping work?  
3. OpenCode: headless/non-interactive flags stability on 1.18.x?  
4. License: Apache-2.0 vs MIT (contributor + corporate comfort)?  
5. Should plan model be fixed template vs LLM-structured JSON schema?  

---

## Next steps

1. Confirm this design (edit open questions).  
2. `/plan-eng-review` — lock module boundaries, state machine, connector interfaces.  
3. Scaffold repo under `~/Projeler/ReplaceMe` (or preferred path).  
4. Dogfood Phase 0 on one live Jira project before TUI investment.  
5. Optional: vault project note via second-brain when you want it tracked.

---

## Decisions locked this session

| Decision | Choice |
|----------|--------|
| Framing | Open-source infra |
| Wedge | Sprint loop |
| Tracker | Jira Cloud first |
| OpenCode role | Orchestrator + worker (no fork) |
| Status quo replaced | Manual Jira + OpenCode chat |
| Primary UX (2026-08-04) | Jira comments only (`rm plan` / `rm approve`); terminal is setup (`auth` + `serve`), not daily driver |
| Approve semantics | `rm approve` = plan gate + implement + test + PR + review (one step) |
| Operator | Human approves plan + merges; **bot** is a dedicated Jira/GitHub identity |
| Assignment | Assign issue to bot like a teammate; `auto_plan_on_assign` drafts plan |
| Lifecycle | plan → approve → implement → **test** → PR → **human-style review** → human merge |
| Human gate | Plan approve + merge; bot never merges |
| Surface (target) | Jira-native bot (comments); TUI optional |
| Name | ReplaceMe = *replace me* (teammate, not personal macro) |
| Spec | `docs/bot-lifecycle.md` |

---

*Generated via gstack /office-hours — 2026-07-29*
