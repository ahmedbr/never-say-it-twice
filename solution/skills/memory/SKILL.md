---
name: memory
description: Use when the person states a decision, rule, habit or correction worth keeping, says they already told you, asks to forget or change a rule, or asks what the project memory holds.
---

# Project memory

The `nsit` command keeps what was agreed, in this project. `nsit help` lists every option.

## Record

    nsit add "Use pnpm, not npm" --why "the lockfile is pnpm-lock.yaml" --deny "npm install"

- One sentence, in the person's terms. Keep names and values exact.
- `--why` is the reason they gave. If they gave none, write "no reason given". Never invent one.
- `--by` when someone else agreed it ("Maria and I decided...").

## Where it applies (pick the narrowest)

| They mean | Use |
|---|---|
| a folder or file type | `--paths "web/**"` |
| a kind of task ("when releasing") | `--task release` |
| a command | `--command "npm publish"` |
| everywhere | no scope |

## When it ends

"until v2 ships" `--until release:2.0`, "until the redesign is merged" `--until merged:redesign`,
"this week" `--until date:YYYY-MM-DD`, anything else `--until-note "..."`.

## Change, end, block

- A newer rule replaces the older one: `--replaces <id>`, or `--replaces-line CLAUDE.md:12` for a hand-written line.
- No longer true: `nsit retire <id> --reason "..."`.
- They forbid a command or edits: add `--deny` or `--deny-edit`; it is blocked from then on. If the rule is already written in a file and gets broken, use `nsit guard`.
- `nsit list` shows what is kept; `nsit check` ends finished rules and reports stale lines.

Never record a password, key, token or `.env` value. One-off requests are not rules.
