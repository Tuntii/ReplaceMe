# Bot setup checklist (one-time)

Goal: **ReplaceMe is a teammate you assign**, not your personal account.

## A. Atlassian (Jira) bot user

1. Create or invite a user, e.g. `replaceme-bot@yourcompany.com`  
   (or a free Atlassian account used only for this).
2. Add them to the Jira site and **SCRUM** (or your) project.
3. Permissions: Browse projects, Assignable user, Add comments, Transition issues.
4. Log in **as the bot** once in the browser.
5. Create API token:  
   https://id.atlassian.com/manage-profile/security/api-tokens  
   Label: `replaceme`.

## B. GitHub bot user

1. Create a machine user, e.g. `replaceme-bot` (or org bot).
2. Invite as collaborator (write) on target repos (e.g. `landing-scrum-6`).
3. Create a classic PAT with `repo` (or fine-grained: contents + PRs + metadata).
4. On the machine that runs serve:

```bash
# either interactive as the bot:
gh auth login

# or non-interactive:
export GH_TOKEN=ghp_...   # bot PAT
gh auth status            # must show bot login
```

## C. Wire ReplaceMe

```bash
cd /path/to/ReplaceMe
pnpm replaceme setup
# mode: bot
# Bot Atlassian email: replaceme-bot@...
# Human operator email: you@...
# Bot GitHub login: replaceme-bot
# paste bot Jira API token when asked

pnpm replaceme doctor
pnpm replaceme serve
```

## D. Daily

1. Create / pick a Jira issue.  
2. **Assignee = bot** (not you).  
3. Bot auto-plans (or you comment `rm plan`).  
4. You comment `rm approve`.  
5. Bot: code → test → PR → review comment.  
6. **You merge**.

## Sanity

| Check | Expect |
|-------|--------|
| `replaceme doctor` | no FAIL; bot≠operator emails |
| `gh auth status` | bot login |
| Jira assignee filter | open tickets on bot |
| PR author on GitHub | bot user |

Until bot accounts exist, dogfood with `mode=personal` is OK — doctor will WARN.
