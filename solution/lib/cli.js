'use strict';
const path = require('path');
const core = require('./core');
const life = require('./lifecycle');

const USAGE = `nsit: the project memory. It writes only inside this project.

  nsit add "<the rule, one sentence>" --why "<reason>" [options]
      --by "<who agreed it>"        default: git user.name
      --paths "web/**"              only for these files (repeatable)
      --task "release"              only when a request is about this (repeatable)
      --command "npm publish"       remind when this command runs (repeatable)
      --deny "npm install"          block this command (repeatable; "re:<regex>" also works)
      --deny-edit "legacy/**"       block edits to these files (repeatable)
      --until "tag:v2.0"            ends by itself: date:YYYY-MM-DD, tag:, release:, merged:<branch>, exists:, gone:
      --until-note "<condition>"    an end condition that needs judgement
      --replaces <id>               the older rule this one replaces (repeatable)
      --replaces-line CLAUDE.md:12  delete the hand-written line this one replaces
      --lesson                      learned from a failure, not said by a person
  nsit guard "<rule already written in a file>" --why "<reason>" --source CLAUDE.md:12 --deny "<command>"
  nsit retire <id> --reason "<why it ended>"
  nsit list
  nsit check                        end finished rules and report stale instruction lines
`;

const MANY = new Set(['paths', 'task', 'command', 'deny', 'deny-edit', 'replaces', 'replaces-line']);
const ONE = new Set(['why', 'by', 'until', 'until-note', 'reason', 'source']);
const FLAGS = new Set(['lesson']);

function parse(argv) {
  const opts = {};
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { words.push(a); continue; }
    const eq = a.indexOf('=');
    const key = a.slice(2, eq > 0 ? eq : undefined);
    if (FLAGS.has(key)) { opts[key] = true; continue; }
    if (!MANY.has(key) && !ONE.has(key)) throw new Error(`unknown option --${key}`);
    const value = eq > 0 ? a.slice(eq + 1) : argv[++i];
    if (value === undefined) throw new Error(`--${key} needs a value`);
    if (MANY.has(key)) (opts[key] = opts[key] || []).push(value); else opts[key] = value;
  }
  return { words, opts };
}

const STOP = new Set('a an the to of in on for and or is are be it we you i use using used do dont not never always please with our this that from now instead should must can'.split(' '));
const tokens = (s) => new Set(String(s).toLowerCase().replace(/[^a-z0-9/._-]+/g, ' ').split(' ').map((w) => w.replace(/[.]+$/, '')).filter((w) => w && !STOP.has(w)));
function similarity(a, b) {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  const both = [...x].filter((w) => y.has(w)).length;
  return both / (x.size + y.size - both);
}

const FILLER = new Set('a an the to of in on for and or is are be it we you our this that here with please should must'.split(' '));
const slug = (text) => String(text).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !FILLER.has(w)).map((w) => w.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).filter(Boolean).slice(0, 4).join('-') || 'rule';

const sameScope = (a, b) => ['paths', 'task', 'command'].every((k) => JSON.stringify(a[k] || []) === JSON.stringify(b[k] || []));

function removeLine(root, spec) {
  const m = spec.match(/^(.*):(\d+)$/);
  if (!m) throw new Error('--replaces-line takes file:line, for example CLAUDE.md:12');
  const rel = path.relative(root, path.resolve(root, m[1])).split(path.sep).join('/');
  if (!life.instructionFiles(root, core.listFiles(root)).includes(rel)) throw new Error(`${rel} is not an instruction file`);
  const file = path.join(root, rel);
  const lines = core.read(file).split('\n');
  const n = Number(m[2]) - 1;
  if (lines[n] === undefined || !lines[n].trim() || /^(#|<!--|- \[)/.test(lines[n])) throw new Error(`${spec} is not a hand-written rule line`);
  const [gone] = lines.splice(n, 1);
  core.write(file, lines.join('\n'));
  const history = path.join(core.dataDir(root), 'history.md');
  const head = core.read(history) || '# Rules that no longer apply\n\n';
  core.write(history, core.redact(`${head}- Removed from ${spec} on ${core.today()} (replaced): ${gone.trim()}\n`, root));
}

function handWritten(root, text, out) {
  for (const file of life.instructionFiles(root, core.listFiles(root))) {
    if (path.basename(file).startsWith('nsit-')) continue;
    core.read(path.join(root, file)).split(/\r?\n/).forEach((l, i) => {
      if (!/^(#|<!--|- \[[a-z0-9-]+\])/.test(l) && similarity(l, text) >= 0.35) {
        out(`Check ${file}:${i + 1} "${l.trim().slice(0, 120)}". If the new rule makes it wrong or repeats it, delete or fix that line.`);
      }
    });
  }
}

function add(root, words, opts, out, guard) {
  const raw = words.join(' ').trim();
  if (!raw) throw new Error('give the rule as one quoted sentence');
  if (!opts.why) throw new Error('--why is required: the reason, or "no reason given"');
  if (opts.until && !life.UNTIL.test(opts.until)) throw new Error('--until takes date:, tag:, release:, merged:, exists: or gone:. Use --until-note for anything else');
  if (guard && !opts.deny && !opts['deny-edit']) throw new Error('guard needs --deny or --deny-edit');
  const state = core.loadState(root);
  const store = core.load(root);
  const text = core.redact(raw.replace(/\s+/g, ' '), root);
  if (text.includes('[secret]')) out('A secret was removed before saving. Secrets are never stored.');
  for (const spec of opts['replaces-line'] || []) removeLine(root, spec);

  const rule = {
    id: '',
    kind: opts.lesson ? 'lesson' : guard ? 'guard' : 'decision',
    text,
    why: core.redact(opts.why, root),
    by: opts.by || core.git(root, ['config', 'user.name']) || 'the user',
    on: core.today(),
    source: opts.source || (opts.lesson ? 'a failed command and the command that worked' : state.lastPrompt ? `said in chat on ${core.today()}: "${state.lastPrompt}"` : 'said in chat'),
    paths: opts.paths,
    task: opts.task,
    command: opts.command,
    deny: opts.deny,
    denyEdit: opts['deny-edit'],
    until: opts.until,
    untilNote: opts['until-note'],
    existing: guard || undefined,
  };
  // "never run X" with --command means: block it
  if (!rule.deny && rule.command) {
    const forbidden = rule.command.filter((c) => {
      const words = c.replace(/^re:/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b(never|don'?t|do not|must not|stop)\\b[^.,;]{0,30}?${words}(?![\\w-])(?!\\S*\\s+(without|unless))`, 'i').test(text);
    });
    if (forbidden.length) rule.deny = forbidden;
  }
  rule.baseline = life.baseline(root, rule.until) || undefined;

  const replaced = new Set(opts.replaces || []);
  for (const old of store.rules) {
    if (similarity(old.text, text) >= 0.7 && sameScope(old, rule)) replaced.add(old.id);
  }
  const known = new Set(store.rules.map((r) => r.id));
  for (const id of replaced) if (!known.has(id)) throw new Error(`no rule "${id}". nsit list shows the ids`);

  const base = slug(text);
  let id = base;
  for (let n = 2; known.has(id); n++) id = `${base}-${n}`;
  rule.id = id;
  if (replaced.size) rule.replaces = [...replaced];

  for (const oldId of replaced) {
    const old = core.retire(root, store, oldId, `replaced by ${id}: ${text}`);
    if (old) out(`Replaced [${oldId}].`);
  }
  store.rules.push(rule);
  core.save(root, store);
  core.render(root, store);

  delete state.pending;
  core.saveState(root, state);

  const scope = core.scopeKind(rule);
  const to = guard ? '.claude/nsit/on-demand.md (the written line stays where it is)'
    : scope === 'global' ? 'CLAUDE.md' : scope === 'paths' ? `.claude/rules/nsit-${id}.md` : '.claude/nsit/on-demand.md';
  out(`Saved [${id}] to ${to}. Applies to: ${core.where(rule)}.${rule.deny || rule.denyEdit ? ' It is enforced.' : ''}`);
  for (const other of store.rules) {
    if (other.id !== id && similarity(other.text, text) >= 0.3) {
      out(`Check [${other.id}] "${other.text}". If it is now outdated: nsit retire ${other.id} --reason "replaced by ${id}"`);
    }
  }
  if (!guard) handWritten(root, text, out);
  const count = store.rules.filter((r) => core.scopeKind(r) === 'global' && !r.existing).length;
  if (count > 20) out(`CLAUDE.md now holds ${count} rules. Retire or narrow the ones that only matter somewhere (--paths, --task).`);
}

function run(argv, cwd = process.cwd(), out = (s) => process.stdout.write(`${s}\n`)) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help') { out(USAGE); return 0; }
  const root = core.findRoot(cwd);
  const { words, opts } = parse(rest);
  if (cmd === 'add' || cmd === 'guard') add(root, words, opts, out, cmd === 'guard');
  else if (cmd === 'retire') {
    if (!words[0] || !opts.reason) throw new Error('usage: nsit retire <id> --reason "<why>"');
    const r = core.retire(root, core.load(root), words[0], core.redact(opts.reason, root));
    if (!r) throw new Error(`no rule "${words[0]}". nsit list shows the ids`);
    const state = core.loadState(root);
    delete state.pending;
    core.saveState(root, state);
    out(`Retired [${r.id}]. Kept in .claude/nsit/history.md.`);
  } else if (cmd === 'list') {
    const rules = core.load(root).rules;
    out(rules.length ? rules.map(core.line).join('\n') : 'No rules kept yet.');
  } else if (cmd === 'check') {
    for (const e of life.expire(root)) out(`Ended [${e.rule.id}]: ${e.reason}.`);
    const found = life.audit(root);
    for (const f of found) out(`Stale: ${f.file}:${f.line} ${f.why}. Line: ${f.text}`);
    if (!found.length) out('No stale instruction lines found.');
  } else throw new Error(`unknown command "${cmd}". Run nsit help`);
  return 0;
}

module.exports = { run, similarity };
