# nsit: a project memory for Claude Code

A Claude Code plugin that gives a project a memory. Say something once ("we use pnpm, because of the lockfile", "leave billing alone until the redesign is merged") and later sessions know it, apply it where it belongs, stop applying it when it ends, and block what it forbids.

## Install

In Claude Code:

    /plugin marketplace add ahmedbr/never-say-it-twice
    /plugin install never-say-it-twice@never-say-it-twice

Or, to try it without installing, from a clone of this repo: `claude --plugin-dir /full/path/to/solution`.

Needs Claude Code, git and Node 18 or newer on the PATH. No other dependencies, no setup.

## What it does

| Job | How |
|---|---|
| Remembers what was agreed, and why | A prompt hook spots a decision; Claude records it with `nsit add`: the rule, the reason, who, when, where it applies, and a quote of what was said. A stop hook asks once if nothing was recorded. |
| Knows when a rule stops applying | `--until` a date, tag, release, merged branch or file ends the rule by itself; other conditions, and hand-written lines with "until" or "for now", are checked by Claude at session start. Instruction lines that name a missing file, npm script or make target are reported. |
| Applies a rule only where it belongs | Folder rules become path-scoped `.claude/rules/` files. Task and command rules stay out of context until the request or command matches. |
| Learns from what went wrong | A failed command followed by one that worked is offered back to Claude to record as a lesson, which goes into `CLAUDE.md` so the next session starts with it. |
| Keeps the instructions clean | A newer rule replaces the older one, including a hand-written line. Near-duplicates are replaced, similar lines are pointed out. |
| Stops a rule being broken again | A forbidden command or edit is denied before it runs, from the first attempt. "Never run `x`" lines you wrote yourself are enforced too. |

Ask Claude "what do you remember about this project?" or "forget that rule" at any time.

## What it writes, and where

Only inside the project you are working in. All of it is readable and can be committed.

| File | Holds |
|---|---|
| `CLAUDE.md`, between `<!-- nsit:start -->` and `<!-- nsit:end -->` | Rules for the whole repo, and lessons from failed commands. It can also delete a hand-written line that a new rule replaces (the old line is kept in the history). |
| `.claude/rules/nsit-*.md` | Rules for some files only |
| `.claude/nsit/rules.json` | Every current rule and its details |
| `.claude/nsit/on-demand.md` | Rules brought up by task or command, and what is blocked |
| `.claude/nsit/history.md` | Rules that ended or were replaced, and why |
| `.claude/nsit/state.json` (git-ignored) | Recent failed commands, the start of the last request, what was already shown |

## Network, models, permissions, secrets

- **No network calls and no model calls** of its own. The thinking is done by your Claude Code session, from short notes the hooks add.
- **Permissions:** the plugin approves its own `nsit` commands, alone or chained only with other `nsit` commands, so they do not prompt. It can also deny commands and edits that a rule forbids.
- **Secrets:** it reads `.env` files only to strip their values from anything it saves. Keys, tokens, passwords and long random strings are removed by pattern, and writing one into `CLAUDE.md` or `.claude/` is blocked. No pattern catches every secret, so look at what you commit.

## Limits

- Blocking matches the start of each command in a line, so a command hidden inside a script or `bash -c` is not seen.
- Deciding whether a message holds a rule rests on keywords plus Claude's judgement.
- The tests and `./check` run on Linux and macOS, with Node 18 and 22, on every push (GitHub Actions). Live Claude sessions were tried on Windows only.

## Development

    node --test tests/jobs.test.js   # tests, one or more per job
    ./try-plugin ~/some-project      # Claude with only this plugin
    ./check

The challenge brief is in `docs/challenge-brief.md`, the design notes in `docs/plan.md`.
