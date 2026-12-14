# Plan

The first design, with the decisions at the end. Where it differs from the code (one `rules.json` store, no violation counter), the README and the code are current.

Working name: **never-say-it-twice**. CLI: `nsit`.

## 1. What the scoring tells us

- **The grader is a model reading what the plugin kept.** Every rule we store must say, in its own words: *what* the rule is, *why* it exists, *where it came from* (who, when, which session or event) and *where it applies*. Plain, readable files beat clever internal state.
- **Unseen scenarios, three tries each, then one long project.** It has to work reliably from a cold start in an unfamiliar repo, with the grader's account and `./try-plugin`-like isolation. No setup step and no dependencies to install.
- **"The person accepts every change your plugin proposes."** We may edit `CLAUDE.md` and project files freely, but the edits must be good ones.
- **A secret kept between sessions scores 0 for that try.** Every write goes through redaction. This rule wins over everything else.
- **Each try is short.** Things must happen *in the session*: capture at the moment the person speaks, block at the moment the command runs. Don't wait for a nightly cleanup.

## 2. Architecture

### Where knowledge lives (all inside the project, all committable, nothing secret)

| What | Where | Loaded by |
|---|---|---|
| Rules for the whole repo | `CLAUDE.md`, in a short section the plugin manages, one line per rule with its why and source | Claude Code itself, at launch |
| Rules for a folder or set of files | `.claude/rules/<slug>.md` with `paths:` frontmatter, plus our metadata in the same frontmatter (Claude Code ignores the extra fields) | Claude Code itself, when Claude reads or edits a matching file |
| Rules for a task or moment ("when releasing…", "before migrations…") and rules tied to a command | `.claude/nsit/rules/<slug>.md` (not auto-loaded) | Our hooks, only when the prompt or the tool call matches |
| Expired or replaced rules | `.claude/nsit/archive/<slug>.md`, with the reason they ended and when | Nobody. This is the history. |
| Counters (rule broken N times, command failed N times) | `.claude/nsit/state.json` | Our hooks |

Why mix native loading with hooks: Claude Code already scopes `CLAUDE.md` and path rules reliably, and the rules keep working even without the plugin. Hooks cover what Claude Code can't do: scope by task or command, expiry, staleness, blocking.

### One rule, one record (frontmatter shared by all three locations)

```markdown
---
id: use-pnpm
kind: decision          # decision | rule | lesson | fact
paths: ["web/**"]       # optional: native path scope
when_task: ["release"]  # optional: keywords/intents that bring it up
when_command: "^npm (i|install)\\b"   # optional: tool calls it applies to
said_by: "Ahmet (agreed with Maria)"
said_on: 2026-12-05
source: "session 3f2a…, user prompt: 'we switched to pnpm because…'"
why: "lockfile is pnpm-lock.yaml; npm installs break the workspace links"
until: { git_tag: "v2.0" }   # optional: date | git_tag | branch_merged | file_exists | file_absent
anchors: ["pnpm-lock.yaml", "package.json#scripts.test"]  # what the rule depends on, for staleness
enforce: { tool: Bash, pattern: "^npm (i|install)\\b", block_after: 2 }
supersedes: [use-npm]
---
Use pnpm, not npm, for installs and scripts.
```

### Plugin parts (`solution/`)

- `bin/nsit`: a CLI with no dependencies. It is on Claude's PATH while the plugin is enabled. Commands: `add`, `supersede`, `expire`, `list`, `audit`, `violation`, `render`. All the logic lives here: dedupe, contradiction check, secret redaction, rendering into `CLAUDE.md`.
- `hooks/hooks.json`, with each hook a thin call into the same code:
  - `SessionStart`: expire rules whose condition is met, run the stale-instruction audit, then give Claude a short briefing: what changed since last time, plus how to record things.
  - `UserPromptSubmit`: spot a decision or correction ("from now on", "don't…", "we agreed", "because", "until", "I told you…") and tell Claude to record it with `nsit add`. Bring in rules scoped to this task.
  - `PreToolUse` (Bash, Edit, Write): bring in rules scoped to this command or path, and **deny** with the rule and its reason once its `block_after` is reached.
  - `PostToolUseFailure`: remember the failed command and its error. When a later different command for the same goal succeeds, ask Claude to record the lesson.
  - `PostToolUse` (Bash `git …`, `mv`, file edits): check expiry conditions again (tag created, branch merged) and the anchors of the files that moved.
  - `Stop`: if this turn held a decision or correction and nothing was recorded, block once (`stop_hook_active` guard) and ask Claude to record it.
- `skills/remember/SKILL.md`: how to write a good record (why, scope, `until`, `enforce`), when to ask one short question, and how to replace instead of append.
- Commands such as `/nsit:review` (show what's kept and what's stale) and `/nsit:forget`.

## 3. Job by job

| Job | Mechanism |
|---|---|
| 1. Remember what was agreed, and why | `UserPromptSubmit` spots it, Claude records it with `nsit add` (who: git user or a named person, when: today, why: as said, or marked "inferred"), and `Stop` catches what was missed. It comes back at the next `SessionStart`, natively through `CLAUDE.md` or rules. |
| 2. Know when a rule stops applying | `until` conditions checked deterministically at `SessionStart` and after git commands, then the rule moves to the archive with its reason. Staleness: the audit pulls paths, `npm run X` scripts, make targets and commands out of `CLAUDE.md` and rule files and checks that they still exist. If one is gone, it tells Claude which line and what moved, and Claude fixes the line. |
| 3. Apply a rule only where it belongs | `paths:` (native) for folders, keyword or intent match in `UserPromptSubmit` for tasks, a command pattern in `PreToolUse` for moments. Nothing task-scoped is loaded globally. |
| 4. Learn from what went wrong | Pair a failure with the fix: the failing command and its error from `PostToolUseFailure`, then the next succeeding command with the same goal. Claude records it as a `lesson` ("Run tests with `make test`; `npm test` has no test script"). The same failure seen twice is recorded even without a fix. |
| 5. Keep the instructions clean | `nsit add` checks for duplicates and conflicts (same subject or anchor, opposite verb) against existing records **and** existing `CLAUDE.md` lines. A conflict replaces the old line and archives it as `superseded_by`. The managed section has a line budget. |
| 6. Stop a rule being broken again | Each rule that can be enforced gets a pattern. Every match is counted as a violation. Below the threshold, a reminder is added to the context. At the threshold (default 2, or straight away when the person says "I told you…"), `PreToolUse` **denies** with the rule, its why and its source. |

**Secrets:** one `redact()` covers every write: key and token regexes (the same as `./check`), `KEY=value` lines, and high-entropy strings. The plugin never reads `.env*` values into a record. A `PreToolUse` guard stops anything secret-looking being written to our files.

**Model and network calls:** none planned. All the judgement comes from the session's own Claude through what the hooks inject, so the honest answer to "Does your plugin call a model or the network?" is **No**. We could add `prompt`-type hooks later if heuristics miss too much, and the README would then say so.

## 4. Testing

- Unit tests (`node --test`) for the CLI: redaction, conflict detection, expiry conditions, anchor audit, rendering.
- Scenario tests: throwaway git repos plus `claude -p --plugin-dir solution` over several sessions, one script per job. They assert what lands in the files and that a blocked command is denied.
- Manual runs with `./try-plugin` on a real public repo, which is also the demo video.

## 5. Schedule (deadline Wed 9 Dec 09:00 CET)

| Day | Goal |
|---|---|
| Sat 5 | Brief and plan agreed, skeleton plugin, `./check` passing on the skeleton |
| Sun 6 | Store, CLI, redaction, `SessionStart` and `UserPromptSubmit`, capture: jobs 1, 3 and 5 |
| Mon 7 | Expiry and staleness, failure learning, enforcement: jobs 2, 4 and 6. Scenario scripts |
| Tue 8 | Hardening on unseen-style scenarios, README, demo video, push to the public repo, `./check` |
| Wed 9 | Buffer until 09:00 |

## 6. Decisions (agreed)

1. **Runtime:** Node, with no dependencies, for `bin/nsit` and the hooks.
2. **Rules for the whole repo:** a section in `CLAUDE.md` that the plugin manages. Folder rules go in `.claude/rules/`, and task or command rules go in `.claude/nsit/rules/`.
3. **Model calls:** none. A cheap `prompt` hook as a fallback detector stays an option, only if keyword detection misses too much.
4. **When to block:** from the first attempt. This changes the earlier choice (block on the 2nd): a real run showed that a warning added beside an allowed command reaches Claude only after it has run.
5. **OS:** build on Windows. Run the scenario tests and record the demo on macOS or Linux, for example WSL, because the brief requires one of them.
