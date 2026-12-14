'use strict';
// Storage, secret removal and rendering. No dependencies, no network.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const START = '<!-- nsit:start -->';
const END = '<!-- nsit:end -->';
const SKIP_DIRS = new Set(['.git', 'node_modules', 'vendor', 'dist', 'build', '.venv', 'target', '.next']);

function git(root, args) {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function findRoot(from) {
  if (process.env.CLAUDE_PROJECT_DIR) return process.env.CLAUDE_PROJECT_DIR;
  const top = git(from, ['rev-parse', '--show-toplevel']);
  let dir = path.resolve(from);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.claude', 'nsit'))) return dir;
    const up = path.dirname(dir);
    if (!top || up === dir || path.resolve(top) === dir) break;
    dir = up;
  }
  return top ? path.resolve(top) : path.resolve(from);
}

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const today = () => new Date().toISOString().slice(0, 10);
const dataDir = (root) => path.join(root, '.claude', 'nsit');

// ---------- files ----------

function listFiles(root) {
  const out = git(root, ['ls-files', '-co', '--exclude-standard']);
  if (out !== null) return out.split('\n').filter(Boolean);
  const files = [];
  (function walk(dir, depth) {
    if (depth > 6 || files.length > 5000) return;
    let entries = [];
    try { entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(rel, depth + 1); } else files.push(rel);
    }
  })('', 0);
  return files;
}

// ---------- secrets ----------

const SECRET_PATTERNS = [
  /sk-(?:ant-)?[A-Za-z0-9_-]{16,}/g,
  /(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /npm_[A-Za-z0-9]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /xox[abprs]-[A-Za-z0-9-]{10,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g,
  /[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/g,
  /[Bb]earer [A-Za-z0-9._~+/-]{16,}/g,
];
// name = value, where the name says it is secret
const NAMED_SECRET = /\b([A-Za-z0-9_]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[A-Za-z0-9_]*)(\s*[:=]\s*|\s+is\s+)(["']?)([^\s"']{4,})\3/gi;

function envValues(root) {
  const values = [];
  if (!root) return values;
  const dirs = [''];
  try {
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (e.isDirectory() && !SKIP_DIRS.has(e.name)) dirs.push(e.name);
    }
  } catch { /* unreadable root */ }
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, dir)); } catch { continue; }
    for (const name of names) {
      if (!/^\.env(\..+)?$/.test(name) || /\.(example|sample|template)$/.test(name)) continue;
      for (const line of read(path.join(root, dir, name)).split(/\r?\n/)) {
        const m = line.match(/^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/);
        if (!m) continue;
        const v = m[1].trim().replace(/^["']|["']$/g, '');
        if (v.length >= 6 && !/^(true|false|localhost|development|production|\d+)$/i.test(v)) values.push(v);
      }
    }
  }
  return values;
}

function redact(text, root) {
  let out = String(text == null ? '' : text);
  for (const v of envValues(root)) out = out.split(v).join('[secret]');
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[secret]');
  out = out.replace(NAMED_SECRET, (m, name, sep, q, value) =>
    /^(\[secret\]|\$|<|process\.|os\.)/.test(value) ? m : `${name}${sep}[secret]`);
  // long random-looking strings: upper, lower and digits, no path separators
  out = out.replace(/\b[A-Za-z0-9_+=-]{32,}\b/g, (s) =>
    /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s) ? '[secret]' : s);
  return out;
}

const hasSecret = (text, root) => redact(text, root) !== String(text);

// ---------- store ----------

function load(root) {
  let store;
  try { store = JSON.parse(read(path.join(dataDir(root), 'rules.json'))); } catch { store = null; }
  return store && Array.isArray(store.rules) ? store : { rules: [] };
}

function save(root, store) {
  write(path.join(dataDir(root), 'rules.json'), redact(JSON.stringify(store, null, 2), root) + '\n');
  const ignore = path.join(dataDir(root), '.gitignore');
  if (!fs.existsSync(ignore)) write(ignore, 'state.json\n');
}

function loadState(root) {
  let s;
  try { s = JSON.parse(read(path.join(dataDir(root), 'state.json'))); } catch { s = {}; }
  return { seen: {}, failures: [], ...s };
}

function saveState(root, state) {
  const keys = Object.keys(state.seen);
  for (const k of keys.slice(0, Math.max(0, keys.length - 10))) delete state.seen[k];
  state.failures = state.failures.slice(-20);
  const ignore = path.join(dataDir(root), '.gitignore');
  if (!fs.existsSync(ignore)) write(ignore, 'state.json\n');
  write(path.join(dataDir(root), 'state.json'), redact(JSON.stringify(state, null, 2), root) + '\n');
}

// ---------- rendering ----------

const list = (v) => (v && v.length ? v : null);
const scopeKind = (r) => (list(r.paths) ? 'paths'
  : list(r.task) || (list(r.command) && r.kind !== 'lesson') ? 'ondemand' : 'global');

function where(r) {
  const parts = [];
  if (list(r.paths)) parts.push(`files in ${r.paths.join(', ')}`);
  if (list(r.task)) parts.push(`tasks about ${r.task.join(', ')}`);
  if (list(r.command)) parts.push(`when running ${r.command.join(', ')}`);
  return parts.join('; ') || 'whole repo';
}

function until(r) {
  return [r.until, r.untilNote].filter(Boolean).join('; ');
}

function line(r) {
  const meta = [
    r.kind === 'lesson' ? `learned from a failed command on ${r.on}` : `said by ${r.by} on ${r.on}`,
    `applies to: ${where(r)}`,
    until(r) && `until: ${until(r)}`,
  ].filter(Boolean).join('; ');
  const lesson = r.kind === 'lesson' ? 'Learned: ' : '';
  return `- [${r.id}] ${lesson}${r.text.replace(/\.?$/, '.')} Why: ${r.why.replace(/\.?$/, '.')} (${meta})`;
}

function renderClaudeMd(root, rules) {
  const file = path.join(root, 'CLAUDE.md');
  const before = read(file);
  const a = before.indexOf(START);
  const b = before.indexOf(END);
  const inner = a >= 0 && b > a ? before.slice(a + START.length, b) : '';
  const lines = inner.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('## '));
  const known = new Map();
  const extra = [];
  for (const l of lines) {
    const m = l.match(/^- \[([a-z0-9-]+)\]/);
    if (m) known.set(m[1], l); else extra.push(l);
  }
  const ours = rules.filter((r) => scopeKind(r) === 'global' && !r.existing).map((r) => known.get(r.id) || line(r));
  const body = [...ours, ...extra];
  let after = before;
  if (a >= 0 && b > a) {
    const block = body.length ? `${START}\n## Project memory\n${body.join('\n')}\n${END}` : '';
    after = before.slice(0, a) + block + before.slice(b + END.length);
  } else if (body.length) {
    after = `${before.replace(/\s*$/, '')}${before.trim() ? '\n\n' : ''}${START}\n## Project memory\n${body.join('\n')}\n${END}\n`;
  }
  if (after !== before) write(file, after);
}

function renderRuleFiles(root, rules) {
  const dir = path.join(root, '.claude', 'rules');
  const wanted = new Map();
  for (const r of rules.filter((x) => scopeKind(x) === 'paths' && !x.existing)) {
    const front = `---\npaths:\n${r.paths.map((p) => `  - ${JSON.stringify(p)}`).join('\n')}\n---\n`;
    wanted.set(`nsit-${r.id}.md`, `${front}${line(r)}\n`);
  }
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /^nsit-.*\.md$/.test(n)); } catch { /* none yet */ }
  for (const n of names) if (!wanted.has(n)) fs.unlinkSync(path.join(dir, n));
  for (const [n, text] of wanted) if (read(path.join(dir, n)) !== text) write(path.join(dir, n), text);
}

function renderOnDemand(root, rules) {
  const file = path.join(dataDir(root), 'on-demand.md');
  const items = rules.filter((r) => scopeKind(r) === 'ondemand' || r.existing || list(r.deny) || list(r.denyEdit));
  if (!items.length) { if (fs.existsSync(file)) fs.unlinkSync(file); return; }
  const out = items.map((r) => {
    const guard = [...(r.deny || []).map((d) => `command \`${d}\``), ...(r.denyEdit || []).map((d) => `edits to \`${d}\``)];
    const home = r.existing ? null : scopeKind(r) === 'global' ? 'CLAUDE.md' : scopeKind(r) === 'paths' ? `.claude/rules/nsit-${r.id}.md` : null;
    if (home) return `- [${r.id}] Blocked: ${guard.join(', ')}. The rule, its reason and source are in ${home}.`;
    return `${line(r)}${guard.length ? `\n  - Blocked: ${guard.join(', ')}` : ''}${r.source ? `\n  - Source: ${r.source}` : ''}`;
  });
  write(file, redact(`# Rules the plugin brings up or enforces at the moment they matter\n\n${out.join('\n')}\n`, root));
}

function render(root, store) {
  const rules = store.rules.map((r) => JSON.parse(redact(JSON.stringify(r), root)));
  renderClaudeMd(root, rules);
  renderRuleFiles(root, rules);
  renderOnDemand(root, rules);
}

function retire(root, store, id, reason) {
  const i = store.rules.findIndex((r) => r.id === id);
  if (i < 0) return null;
  const [r] = store.rules.splice(i, 1);
  const file = path.join(dataDir(root), 'history.md');
  const head = read(file) || '# Rules that no longer apply\n\n';
  write(file, redact(`${head}${line(r)}\n  - Ended ${today()}: ${reason}\n`, root));
  save(root, store);
  render(root, store);
  return r;
}

module.exports = {
  START, END, git, findRoot, read, write, today, dataDir, listFiles, redact, hasSecret,
  load, save, loadState, saveState, line, where, scopeKind, render, retire,
};
