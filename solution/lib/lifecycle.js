'use strict';
// When a rule stops applying, and which written lines point at things that are gone.
const fs = require('fs');
const path = require('path');
const core = require('./core');

const UNTIL = /^(date|tag|release|merged|exists|gone):(.+)$/;

function versionParts(v) {
  return String(v).replace(/^v/i, '').split(/[.+-]/).map((n) => parseInt(n, 10) || 0);
}
function atLeast(have, want) {
  const a = versionParts(have);
  const b = versionParts(want);
  for (let i = 0; i < b.length; i++) {
    if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i];
  }
  return true;
}

function branchRef(root, branch) {
  for (const ref of [branch, `origin/${branch}`]) {
    const sha = core.git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (sha) return sha;
  }
  return null;
}
const isAncestor = (root, sha) => core.git(root, ['merge-base', '--is-ancestor', sha, 'HEAD']) !== null;

// What was already true when the rule was made, so it does not end at birth.
function baseline(root, cond) {
  const m = cond && cond.match(UNTIL);
  if (!m || m[1] !== 'merged') return null;
  const sha = branchRef(root, m[2].trim());
  return { sha, merged: sha ? isAncestor(root, sha) : false, head: core.git(root, ['rev-parse', 'HEAD']) };
}

// Returns the reason the condition is met, or null.
function met(root, rule) {
  const m = rule.until && rule.until.match(UNTIL);
  if (!m) return null;
  const [, type, raw] = m;
  const value = raw.trim();
  if (type === 'date') return core.today() > value ? `the date ${value} has passed` : null;
  if (type === 'exists') return fs.existsSync(path.join(root, value)) ? `${value} now exists` : null;
  if (type === 'gone') return fs.existsSync(path.join(root, value)) ? null : `${value} is gone`;
  if (type === 'tag' || type === 'release') {
    const tags = (core.git(root, ['tag', '--list']) || '').split('\n').filter(Boolean);
    const hit = tags.find((t) => t === value || t.replace(/^v/i, '') === value.replace(/^v/i, ''));
    if (hit) return `tag ${hit} exists`;
    if (type === 'release') {
      try {
        const v = JSON.parse(core.read(path.join(root, 'package.json'))).version;
        if (v && atLeast(v, value)) return `package.json is at version ${v}`;
      } catch { /* no package.json */ }
    }
    return null;
  }
  const base = rule.baseline || {};
  const sha = branchRef(root, value);
  if (core.git(root, ['branch', '--show-current']) === value) return null;
  // An empty new branch is also "in HEAD": count it only if it was seen ahead, or came in through a merge.
  if (sha && !isAncestor(root, sha)) rule.seenAhead = true;
  else if (sha && !(base.merged && sha === base.sha)) {
    const mainline = (core.git(root, ['rev-list', '--first-parent', '-n', '5000', 'HEAD']) || '').split('\n');
    if (rule.seenAhead || !mainline.includes(sha)) return `branch ${value} is merged`;
  }
  if (base.head) {
    const merges = core.git(root, ['log', '--format=%s', `${base.head}..HEAD`]) || '';
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\bmerge\\b.*(^|[\\s'/])${escaped}($|[\\s'])`, 'im').test(merges)) return `a merge of ${value} is in the history`;
  }
  return null;
}

function expire(root) {
  const store = core.load(root);
  const ended = [];
  for (const rule of [...store.rules]) {
    const seen = rule.seenAhead;
    const reason = met(root, rule);
    if (rule.seenAhead && !seen) core.save(root, store);
    if (reason && core.retire(root, store, rule.id, `condition met: ${reason}`)) ended.push({ rule, reason });
  }
  return ended;
}

// ---------- stale instructions ----------

const EXT = /\.(js|jsx|ts|tsx|mjs|cjs|json|md|py|rb|go|rs|java|kt|php|cs|sh|yml|yaml|toml|sql|css|scss|html|vue|svelte|lock|txt|ini|cfg|xml|gradle|swift|c|h|cpp)$/i;

function instructionFiles(root, files) {
  const out = files.filter((f) => /(^|\/)(CLAUDE|AGENTS|CLAUDE\.local)\.md$/.test(f));
  for (const f of ['CLAUDE.md', 'CLAUDE.local.md']) {
    if (!out.includes(f) && fs.existsSync(path.join(root, f))) out.push(f);
  }
  try {
    for (const n of fs.readdirSync(path.join(root, '.claude', 'rules'))) {
      if (n.endsWith('.md')) out.push(`.claude/rules/${n}`);
    }
  } catch { /* no rules folder */ }
  return [...new Set(out)];
}

function scripts(root, files, dir) {
  const names = new Set();
  let found = false;
  const near = dir && dir !== '.' ? `${dir}/package.json` : 'package.json';
  for (const f of [near, ...files.filter((x) => /(^|\/)package\.json$/.test(x)).slice(0, 30)]) {
    try {
      const json = JSON.parse(core.read(path.join(root, f)));
      found = true;
      Object.keys(json.scripts || {}).forEach((s) => names.add(s));
    } catch { /* missing or broken */ }
  }
  return found ? names : null;
}

function makeTargets(root, files) {
  const makefiles = files.filter((f) => /(^|\/)(Makefile|makefile|GNUmakefile)$/.test(f));
  if (!makefiles.length) return null;
  const names = new Set();
  for (const f of makefiles) {
    for (const m of core.read(path.join(root, f)).matchAll(/^([A-Za-z0-9_.-]+)\s*:(?!=)/gm)) names.add(m[1]);
  }
  return names;
}

function problem(root, files, dir, token) {
  const script = token.match(/^(?:npm|pnpm|yarn|bun) run (?:-s )?([A-Za-z0-9:_.-]+)/);
  if (script) {
    const names = scripts(root, files, dir);
    if (names && !names.has(script[1])) return `no "${script[1]}" script in package.json (has: ${[...names].slice(0, 12).join(', ') || 'none'})`;
    return null;
  }
  const make = token.match(/^make ([A-Za-z0-9_.-]+)$/);
  if (make) {
    const names = makeTargets(root, files);
    if (!names) return 'there is no Makefile';
    return names.has(make[1]) ? null : `no "${make[1]}" target in the Makefile (has: ${[...names].slice(0, 12).join(', ')})`;
  }
  let p = token.replace(/(:\d+)+$/, '').replace(/^\.\//, '');
  if (/\s|[*<>{}$|=()]|:\/\/|^[-~/@]|\.\.|^[A-Za-z]:/.test(p) || /^\.env/.test(p)) return null;
  const slash = p.includes('/');
  if (!slash && !EXT.test(p)) return null;
  // "and/or", "feature/x": only treat as a path when it ends like one, or starts in a real folder
  p = p.replace(/\/$/, '');
  const first = p.split('/')[0];
  if (slash && !EXT.test(p) && !token.endsWith('/') && !fs.existsSync(path.join(root, first))) return null;
  if (fs.existsSync(path.join(root, p)) || fs.existsSync(path.join(root, dir, p))) return null;
  if (files.some((f) => f === p || f.endsWith(`/${p}`))) return null;
  if (core.git(root, ['check-ignore', '-q', p]) !== null) return null;
  const base = path.basename(p);
  const moved = files.filter((f) => path.basename(f) === base).slice(0, 3);
  return `${p} does not exist${moved.length ? ` (found: ${moved.join(', ')})` : ''}`;
}

function audit(root) {
  const files = core.listFiles(root);
  const findings = [];
  for (const file of instructionFiles(root, files)) {
    const dir = path.dirname(file).startsWith('.claude') ? '.' : path.dirname(file);
    let fenced = false;
    core.read(path.join(root, file)).split(/\r?\n/).forEach((text, i) => {
      if (/^\s*```/.test(text)) { fenced = !fenced; return; }
      if (fenced || /^\s*-\s*["']/.test(text)) return;
      for (const m of text.matchAll(/`([^`\n]+)`/g)) {
        const why = problem(root, files, dir, m[1].trim());
        if (why) findings.push({ file, line: i + 1, text: text.trim().slice(0, 160), why });
      }
    });
  }
  return findings.slice(0, 10);
}

module.exports = { UNTIL, baseline, expire, audit, instructionFiles };
