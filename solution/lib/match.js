'use strict';
// Matching commands and paths against rules.
const path = require('path');
const core = require('./core');

// Split a shell line into commands, leaving quoted text alone.
function segments(command) {
  const out = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"') { cur += c + (command[++i] || ''); continue; }
      cur += c;
    } else if (c === '"' || c === "'") { quote = c; cur += c; }
    else if (c === '\\') { cur += c + (command[++i] || ''); }
    else if (';|&\n()`'.includes(c)) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out
    .map((s) => s.trim().replace(/^(?:\$|(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)|(?:sudo|time|nohup|env|exec)\s+)+/, '').replace(/\s+/g, ' '))
    .filter(Boolean);
}

// pattern: the start of a command ("npm install"), or "re:<regex>" tested on each command.
function commandMatches(pattern, command) {
  if (pattern.startsWith('re:')) {
    try {
      const re = new RegExp(pattern.slice(3));
      return segments(command).some((s) => re.test(s));
    } catch { return false; }
  }
  const want = pattern.trim().replace(/\s+/g, ' ');
  return segments(command).some((s) => s === want || s.startsWith(`${want} `));
}

function globToRegex(glob) {
  let re = '';
  const g = glob.replace(/^\.\//, '').replace(/\/$/, '/**');
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') { re += g[i + 2] === '/' ? '(?:.*/)?' : '.*'; i += g[i + 2] === '/' ? 2 : 1; }
      else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') re += '(?:';
    else if (c === '}') re += ')';
    else if (c === ',') re += '|';
    else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

function relative(root, file) {
  return path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
}

const pathMatches = (globs, rel) => (globs || []).some((g) => globToRegex(g).test(rel));

// "Never run `x`" lines written by hand become guards, without anyone registering them.
const WRITTEN = /\b(?:never|don'?t|do not|must not)\s+(?:ever\s+)?(?:run|use|call|execute)\s+`([^`\n]+)`(?!\s*(?:without|unless|on|in|for|when|with|to|if|directly|outside|inside)\b)/gi;

function writtenGuards(root, files) {
  const guards = [];
  for (const file of files) {
    core.read(path.join(root, file)).split(/\r?\n/).forEach((text, i) => {
      if (/^- \[[a-z0-9-]+\]/.test(text)) return;
      for (const m of text.matchAll(WRITTEN)) {
        if (!/\s|^(npm|yarn|pnpm|npx|make|pip)$/.test(m[1])) continue;
        const dir = path.dirname(file).replace(/\\/g, '/');
        guards.push({
          id: `written-${file.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-${i + 1}`,
          text: text.replace(/^\s*[-*]\s*/, '').trim(),
          why: `it is written in ${file} line ${i + 1}`,
          deny: [m[1]],
          dir: dir === '.' || dir.startsWith('.claude') ? '' : dir,
        });
      }
    });
  }
  return guards;
}

module.exports = { segments, commandMatches, globToRegex, relative, pathMatches, writtenGuards };
