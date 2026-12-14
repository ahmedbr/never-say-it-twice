'use strict';
// One handler per hook event. Each returns the JSON to print, or nothing.
const fs = require('fs');
const path = require('path');
const core = require('./core');
const life = require('./lifecycle');
const match = require('./match');
const { similarity } = require('./cli');

const SHELL = new Set(['Bash', 'PowerShell']);
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const context = (event, parts) => (parts.length
  ? { hookSpecificOutput: { hookEventName: event, additionalContext: parts.join('\n') } }
  : undefined);

const endedText = (ended) => ended.map((e) => `Rule [${e.rule.id}] "${e.rule.text}" ended because ${e.reason}. Do not follow it any more.`);

const staleText = (found) => found.map((f) => `- ${f.file}:${f.line}: ${f.why}. Line: ${f.text}`);

// A record whose CLAUDE.md line someone deleted by hand stays deleted.
function dropHandDeleted(root) {
  const md = core.read(path.join(root, 'CLAUDE.md'));
  const store = core.load(root);
  for (const r of [...store.rules]) {
    if (core.scopeKind(r) === 'global' && !r.existing && !md.includes(`- [${r.id}]`)) {
      core.retire(root, store, r.id, 'its line was removed from CLAUDE.md by hand');
    }
  }
}

function sessionStart(root) {
  dropHandDeleted(root);
  const ended = life.expire(root);
  const found = life.audit(root);
  const notes = core.load(root).rules.filter((r) => r.untilNote);
  const conditional = [];
  for (const file of life.instructionFiles(root, core.listFiles(root))) {
    if (path.basename(file).startsWith('nsit-')) continue;
    core.read(path.join(root, file)).split(/\r?\n/).forEach((l, i) => {
      if (!/^(#|<!--|- \[[a-z0-9-]+\])/.test(l) && /\b(until|for now|temporar(y|ily)|for the time being|while the|during the)\b/i.test(l)) {
        conditional.push(`- ${file}:${i + 1}: ${l.trim().slice(0, 160)}`);
      }
    });
  }
  const parts = [
    'nsit (project memory plugin) is active. The person should never have to say something twice.',
    '- When the person states a decision, rule, habit, reason or correction that should outlast this session, record it in the same turn with the `nsit add` command (run `nsit help` for options; run it on its own, not chained). When it forbids a command or edits, add --deny or --deny-edit so it is enforced. Scope it: --paths for files, --task or --command for moments; no scope only if it really holds everywhere. Give --why, and --until when they say when it ends. One-off requests are not rules.',
    '- Changing a rule: `nsit add ... --replaces <id>`. A rule that no longer applies: `nsit retire <id> --reason "..."`. Never add a line that contradicts another one.',
    '- If a rule written in CLAUDE.md gets broken, or the person says they already told you: `nsit guard` (for a written line) or `nsit add --replaces <id> --deny ...`, so it is blocked.',
    '- Never put a password, key or token in a rule.',
    ...endedText(ended),
  ];
  if (found.length) parts.push('These instruction lines no longer match the code. Fix or delete each one (tell the person what changed), and do not follow them as written:', ...staleText(found));
  if (conditional.length) parts.push('These written lines only hold for a while. Check each (git log, tags, branches, files); if its condition is met, delete the line and tell the person why:', ...conditional.slice(0, 8));
  if (notes.length) parts.push('Check whether these have ended; if so, retire them:', ...notes.map((r) => `- [${r.id}] "${r.text}" until: ${r.untilNote}`));
  return context('SessionStart', parts);
}

const STRONG = /\b(from now on|always|never|we (?:have )?(?:agreed|decided)|let'?s (?:always|never|agree)|until|i(?:'ve| have)? (?:already )?(?:told|said)|no longer|not anymore|any ?more|remember|instead of|because|keep in mind|going forward)\b/i;
const WEAK = /\b(don'?t|do not|stop|we (?:use|don'?t)|use|prefer|make sure|leave|alone|moved|renamed|switch(?:ed)?|should|must|convention|call(?:ed)? it)\b/i;
const REPEAT = /\b(i(?:'ve| have)? (?:already )?(?:told|said)|(?:said|told you) (?:this |that )?(?:before|already)|you (?:did it|keep|still)|once again|how many times)\b/i;

function wordIn(word, text) {
  const escaped = word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}(s|d|ed|ing)?($|[^a-z0-9])`).test(text);
}

function promptSubmit(root, input) {
  const prompt = String(input.prompt || '');
  if (/^\s*\//.test(prompt)) return undefined;
  const parts = endedText(life.expire(root));
  const state = core.loadState(root);
  const store = core.load(root);
  state.lastPrompt = core.redact(prompt, root).replace(/\s+/g, ' ').trim().slice(0, 220);

  const lower = prompt.toLowerCase();
  const due = store.rules.filter((r) => (r.task || []).some((t) => wordIn(t, lower)));
  if (due.length) parts.push('Rules for this task:', ...due.map(core.line));

  const strong = STRONG.test(prompt);
  if (strong || WEAK.test(prompt)) {
    parts.push('If this message holds a decision, rule or correction that should outlast this session, record it now with `nsit add` (who, --why, scope, --until; --deny "<command>" when it forbids a command, --deny-edit when it forbids changing files). If it is only about the current task, record nothing.');
    const near = store.rules.filter((r) => core.scopeKind(r) === 'global' || similarity(r.text, prompt) >= 0.15);
    if (near.length) parts.push(`Already kept (use --replaces, do not duplicate): ${near.map((r) => `[${r.id}] ${r.text}`).join(' | ')}`.slice(0, 1500));
    if (REPEAT.test(prompt)) parts.push('The person is repeating themselves. Make sure the rule is kept with --deny or --deny-edit (or `nsit guard` if it is already written) so it is blocked next time.');
  }
  if (strong) state.pending = { session: input.session_id, kind: 'said' };
  else delete state.pending;
  core.saveState(root, state);
  return context('UserPromptSubmit', parts);
}

// `nsit ...`, alone or chained only with other nsit commands, needs no permission prompt.
function isPlainNsit(command) {
  if (!/^\s*nsit(\s|$)/.test(command)) return false;
  const bare = command.replace(/'[^']*'|"(?:\\[\s\S]|[^"\\$`])*"/g, 'Q');
  return bare.replace(/\s2>&1/g, '').split(/&&|\|\||[;|]/)
    .every((part) => /^[ \t]*(nsit([ \t]+[^;&|<>`$\\(){}"'\n\r]*)?|head([ \t]+-n)?([ \t]+-?\d+)?)[ \t]*$/.test(part));
}

function seenOnce(state, session, id) {
  const seen = state.seen[session] || (state.seen[session] = []);
  if (seen.includes(id)) return false;
  seen.push(id);
  return true;
}

const deny = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

// A note added beside an allowed call reaches Claude only after it ran, so forbidden actions are denied at once.
function refusal(rule, what) {
  const who = rule.existing ? `Source: ${rule.source}` : `Said by ${rule.by} on ${rule.on}`;
  return deny(`Blocked by project memory: ${what} breaks [${rule.id}] "${rule.text}" Why: ${rule.why}. ${who}. Do it the way the rule says. Only if the person says the rule no longer holds, retire it with nsit retire ${rule.id}.`.replace(/\.\./g, '.'));
}

function preTool(root, input) {
  const tool = input.tool_name;
  const args = input.tool_input || {};
  const session = input.session_id || 'none';
  const state = core.loadState(root);
  const rules = core.load(root).rules;
  const parts = [];

  if (SHELL.has(tool)) {
    const command = String(args.command || '');
    if (isPlainNsit(command)) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'project memory command' } };
    }
    if (/^\s*nsit(\s|$)/.test(command)) return undefined;
    const written = match.writtenGuards(root, life.instructionFiles(root, core.listFiles(root)))
      .filter((g) => !g.dir || String(input.cwd || '').split(path.sep).join('/').includes(g.dir));
    const broken = [...rules, ...written].find((r) => (r.deny || []).some((p) => match.commandMatches(p, command)));
    if (broken) return refusal(broken, `\`${command.slice(0, 120)}\``);
    for (const r of rules) {
      if ((r.command || []).some((p) => match.commandMatches(p, command)) && seenOnce(state, session, r.id)) parts.push(core.line(r));
    }
  } else if (EDITS.has(tool)) {
    const file = args.file_path || args.notebook_path;
    if (!file) return undefined;
    const rel = match.relative(root, file);
    const content = [args.content, args.new_string, args.new_source, ...(args.edits || []).map((e) => e.new_string)].filter(Boolean).join('\n');
    if (/(^|\/)(CLAUDE(\.local)?\.md|AGENTS\.md)$|^\.claude\//.test(rel) && core.hasSecret(content, root)) {
      return deny('Blocked by project memory: this would write a secret into a file that is kept between sessions. Refer to where the value lives (for example a variable name in .env), never the value.');
    }
    const broken = rules.find((r) => match.pathMatches(r.denyEdit, rel));
    if (broken) return refusal(broken, `editing ${rel}`);
    for (const r of rules) {
      if (match.pathMatches(r.paths, rel) && seenOnce(state, session, r.id)) parts.push(core.line(r));
    }
  } else return undefined;

  if (parts.length) core.saveState(root, state);
  return context('PreToolUse', parts);
}

// ---------- learning from failures ----------

const GOALS = [/test|spec\b|jest|vitest|pytest/, /build|compile/, /lint|eslint|ruff/, /format|prettier/, /typecheck|tsc\b|mypy/,
  /install|\badd\b|\bsync\b/, /migrat/, /seed/, /deploy|publish|release/, /\bstart\b|\bdev\b|serve|\bup\b/];
const IGNORE = /^(ls|cat|grep|rg|find|cd|pwd|echo|head|tail|which|test|\[|wc|sed|awk|dir|get-\S+|select-\S+|nsit)$/i;
const goals = (command) => GOALS.map((g, i) => (g.test(command) ? i : -1)).filter((i) => i >= 0);
const worthLearning = (command) => {
  const first = match.segments(command).filter((s) => !/^cd\b/.test(s))[0];
  return Boolean(first) && !IGNORE.test(first.split(' ')[0]);
};

function toolFailed(root, input) {
  if (!SHELL.has(input.tool_name) || input.is_interrupt) return undefined;
  const command = String((input.tool_input || {}).command || '');
  if (!worthLearning(command)) return undefined;
  const state = core.loadState(root);
  const clean = core.redact(command, root).slice(0, 300);
  const error = core.redact(String(input.error || ''), root).split('\n').filter((l) => l.trim()).slice(-4).join(' / ').slice(0, 400);
  const before = state.failures.filter((f) => f.command === clean && f.session !== input.session_id).length;
  state.failures.push({ command: clean, error, session: input.session_id, on: core.today() });
  core.saveState(root, state);
  if (!before) return undefined;
  return context('PostToolUseFailure', [`\`${clean}\` has failed in an earlier session too (${error}). Once you know what works here, record it: nsit add "<what to run>" --why "<why the old way fails>" --lesson --command "${clean.replace(/"/g, '\\"')}"`]);
}

function toolSucceeded(root, input) {
  const tool = input.tool_name;
  const args = input.tool_input || {};
  const parts = [];
  if (SHELL.has(tool)) {
    const command = String(args.command || '');
    if (/\bgit\b|\bnpm version\b/.test(command)) parts.push(...endedText(life.expire(root)));
    if (/\b(git (mv|rm|pull|merge|checkout|switch)|mv|rm)\b/.test(command)) {
      const found = life.audit(root);
      if (found.length) parts.push('Instruction lines that no longer match the code (fix or delete them):', ...staleText(found));
    }
    if (worthLearning(command)) {
      const state = core.loadState(root);
      const clean = core.redact(command, root).slice(0, 300);
      const had = state.failures.length;
      state.failures = state.failures.filter((f) => f.command !== clean);
      const g = goals(clean);
      const failed = [...state.failures].reverse().find((f) => f.session === input.session_id && !f.resolved && goals(f.command).some((x) => g.includes(x)));
      if (failed) {
        failed.resolved = clean;
        state.pending = { session: input.session_id, kind: 'lesson' };
        parts.push(`\`${failed.command}\` failed (${failed.error}) and \`${clean}\` worked. If that is how this project works (not a one-off typo), record it so the next session does not repeat it: nsit add "<what to run, and when>" --why "<why the other fails>" --lesson --command "${failed.command.replace(/"/g, '\\"')}"`);
      }
      if (failed || had !== state.failures.length) core.saveState(root, state);
    }
  } else if (EDITS.has(tool) && /(^|[\\/])(package\.json|Makefile)$/.test(String(args.file_path || ''))) {
    const found = life.audit(root);
    if (found.length) parts.push('Instruction lines that no longer match the code (fix or delete them):', ...staleText(found));
  }
  return context('PostToolUse', parts);
}

function stop(root, input) {
  if (input.stop_hook_active) return undefined;
  const state = core.loadState(root);
  const pending = state.pending;
  if (!pending || pending.session !== input.session_id) return undefined;
  delete state.pending;
  core.saveState(root, state);
  const what = pending.kind === 'lesson'
    ? 'A command failed and another one worked, and nothing was recorded.'
    : 'The last message looked like a decision or rule, and nothing was recorded.';
  return { decision: 'block', reason: `${what} If it should outlast this session, record it with nsit add (or nsit retire) now. If not, or if it is already written down, just finish without mentioning this.` };
}

const handlers = {
  SessionStart: sessionStart,
  UserPromptSubmit: promptSubmit,
  PreToolUse: preTool,
  PostToolUse: toolSucceeded,
  PostToolUseFailure: toolFailed,
  Stop: stop,
};

function handle(input) {
  const handler = handlers[input.hook_event_name];
  if (!handler) return undefined;
  const root = core.findRoot(input.cwd || process.cwd());
  if (!fs.existsSync(root)) return undefined;
  return handler(root, input);
}

module.exports = { handle, isPlainNsit };
