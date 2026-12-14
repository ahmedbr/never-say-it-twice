'use strict';
// One or more tests per scored job. Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

delete process.env.CLAUDE_PROJECT_DIR;
const { run } = require('../solution/lib/cli');
const { handle, isPlainNsit } = require('../solution/lib/hooks');

function project(files = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'nsit-')));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Sam');
  git('config', 'user.email', 'sam@example.invalid');
  for (const [name, text] of Object.entries(files)) put(root, name, text);
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', 'start');
  return { root, git };
}
function put(root, name, text) {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), text);
}
const read = (root, name) => (fs.existsSync(path.join(root, name)) ? fs.readFileSync(path.join(root, name), 'utf8') : '');
function nsit(root, ...args) {
  const out = [];
  run(args, root, (s) => out.push(s));
  return out.join('\n');
}
const hook = (root, event, more = {}, session = 's1') => handle({ hook_event_name: event, cwd: root, session_id: session, ...more });
const said = (result) => (result && result.hookSpecificOutput && result.hookSpecificOutput.additionalContext) || '';
const bash = (root, command, session) => hook(root, 'PreToolUse', { tool_name: 'Bash', tool_input: { command } }, session);
const denied = (result) => Boolean(result && result.hookSpecificOutput.permissionDecision === 'deny');

test('keeps a decision with who, when, why and where', () => {
  const { root } = project({ 'CLAUDE.md': '# App\n' });
  hook(root, 'UserPromptSubmit', { prompt: 'We agreed with Maria to use pnpm from now on, the lockfile is pnpm' });
  nsit(root, 'add', 'Use pnpm, not npm', '--why', 'the lockfile is pnpm-lock.yaml', '--by', 'Sam and Maria');
  const md = read(root, 'CLAUDE.md');
  assert.match(md, /^# App/);
  assert.match(md, /Use pnpm, not npm\. Why: the lockfile is pnpm-lock\.yaml\. \(said by Sam and Maria on \d{4}-\d\d-\d\d; applies to: whole repo\)/);
  assert.match(read(root, '.claude/nsit/rules.json'), /We agreed with Maria/);
});

test('a path rule goes to its own file and only shows for that folder', () => {
  const { root } = project({ 'web/app.js': '', 'api/app.js': '' });
  nsit(root, 'add', 'Use fetch, not axios', '--why', 'bundle size', '--paths', 'web/**');
  const file = fs.readdirSync(path.join(root, '.claude/rules'))[0];
  assert.match(read(root, `.claude/rules/${file}`), /paths:\n {2}- "web\/\*\*"/);
  assert.equal(read(root, 'CLAUDE.md'), '');
  const edit = (name) => said(hook(root, 'PreToolUse', { tool_name: 'Edit', tool_input: { file_path: path.join(root, name), new_string: 'x' } }));
  assert.equal(edit('api/app.js'), '');
  assert.match(edit('web/app.js'), /Use fetch/);
});

test('a task rule only comes up for that task', () => {
  const { root } = project();
  nsit(root, 'add', 'Update CHANGELOG.md first', '--why', 'support reads it', '--task', 'release');
  assert.doesNotMatch(said(hook(root, 'UserPromptSubmit', { prompt: 'fix the header colour' })), /CHANGELOG/);
  assert.match(said(hook(root, 'UserPromptSubmit', { prompt: 'prepare the release' })), /CHANGELOG/);
});

test('a rule ends when the tag or the merge happens', () => {
  const { root, git } = project({ 'CLAUDE.md': '' });
  nsit(root, 'add', 'Freeze the API', '--why', 'release week', '--until', 'release:2.0');
  nsit(root, 'add', 'Leave the billing page alone', '--why', 'redesign in progress', '--until', 'merged:redesign');
  git('add', '-A');
  git('commit', '-q', '-m', 'rules');
  git('checkout', '-q', '-b', 'redesign');
  hook(root, 'SessionStart');
  assert.match(read(root, 'CLAUDE.md'), /billing/, 'a fresh branch is not merged');
  put(root, 'billing.html', 'new');
  git('add', '-A');
  git('commit', '-q', '-m', 'redesign');
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', 'redesign', '-m', "Merge branch 'redesign'");
  git('tag', 'v2.0');
  const note = said(hook(root, 'SessionStart', {}, 's2'));
  assert.match(note, /Freeze the API.*ended because tag v2\.0/);
  assert.match(note, /billing.*ended because/);
  assert.doesNotMatch(read(root, 'CLAUDE.md'), /billing|Freeze/);
  assert.match(read(root, '.claude/nsit/history.md'), /Ended .*condition met/);
});

test('notices instructions that went stale when the code moved', () => {
  const { root } = project({
    'CLAUDE.md': 'Config is in `src/config.js`.\nRun `npm run unit` before pushing.\nHandlers live in `src/app/`.\nUse `and/or` wisely.\n',
    'src/app/config.js': '',
    'package.json': '{"scripts":{"test":"node --test"}}',
  });
  const note = said(hook(root, 'SessionStart'));
  assert.match(note, /src\/config\.js does not exist \(found: src\/app\/config\.js\)/);
  assert.match(note, /no "unit" script/);
  assert.doesNotMatch(note, /and\/or|Handlers live/);
});

test('learns from a failure followed by the fix', () => {
  const { root } = project();
  hook(root, 'PostToolUseFailure', { tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 1\nMissing script: "test"' });
  const note = said(hook(root, 'PostToolUse', { tool_name: 'Bash', tool_input: { command: 'make test' } }));
  assert.match(note, /`npm test` failed .* `make test` worked/);
  assert.equal(hook(root, 'Stop').decision, 'block');
  nsit(root, 'add', 'Run tests with make test', '--why', 'there is no npm test script', '--lesson', '--command', 'npm test');
  assert.match(read(root, 'CLAUDE.md') + read(root, '.claude/nsit/on-demand.md'), /learned from a failed command/);
  assert.match(said(bash(root, 'npm test', 's2')), /make test/);
});

test('a newer rule replaces the old one instead of contradicting it', () => {
  const { root } = project({ 'CLAUDE.md': '# App\n- Start the server with npm start.\n' });
  nsit(root, 'add', 'The dev server runs on port 3000', '--why', 'default');
  const out = nsit(root, 'add', 'The dev server runs on port 4000', '--why', '3000 is taken', '--replaces', 'dev-server-runs-port');
  assert.match(out, /Replaced/);
  assert.doesNotMatch(read(root, 'CLAUDE.md'), /port 3000/);
  nsit(root, 'add', 'Start the server with make dev', '--why', 'npm start was removed', '--replaces-line', 'CLAUDE.md:2');
  assert.doesNotMatch(read(root, 'CLAUDE.md'), /with npm start\./);
  nsit(root, 'add', 'Start the server with make dev', '--why', 'npm start was removed');
  assert.equal(read(root, 'CLAUDE.md').match(/with make dev/g).length, 1, 'no duplicates');
});

test('blocks what a rule forbids', () => {
  const { root } = project({ 'CLAUDE.md': '- Never run `npm publish` by hand.\n' });
  nsit(root, 'add', 'Use pnpm, not npm', '--why', 'lockfile', '--deny', 'npm install', '--deny', 'npm i');
  assert.ok(denied(bash(root, 'npm install left-pad')));
  assert.ok(denied(bash(root, 'cd web && npm i', 's2')), 'still blocked in a later session');
  assert.ok(!denied(bash(root, 'echo "npm install"')), 'quoted text is not a command');
  assert.ok(!denied(bash(root, 'pnpm install')));
  nsit(root, 'add', 'Do not edit generated files', '--why', 'they are rebuilt', '--deny-edit', 'gen/**');
  assert.ok(denied(hook(root, 'PreToolUse', { tool_name: 'Write', tool_input: { file_path: path.join(root, 'gen/a.js'), content: '' } })));
  assert.ok(denied(bash(root, 'npm publish')), 'a hand-written "never run" line is enforced too');
});

test('"never run X" saved with --command is enforced', () => {
  const { root } = project();
  nsit(root, 'add', 'Never run npm install here; use pnpm', '--why', 'lockfile', '--command', 'npm install');
  assert.ok(denied(bash(root, 'npm install left-pad')));
});

test('scoped rules stay out of unrelated prompts', () => {
  const { root } = project();
  nsit(root, 'add', 'Use fetch, not axios', '--why', 'bundle size', '--paths', 'web/**');
  assert.doesNotMatch(said(hook(root, 'UserPromptSubmit', { prompt: 'you should rename the database table' })), /axios/);
});

test('a lesson is in CLAUDE.md before the command runs again', () => {
  const { root } = project();
  nsit(root, 'add', 'Run tests with make test', '--why', 'there is no npm test script', '--lesson', '--command', 'npm test');
  assert.match(read(root, 'CLAUDE.md'), /Learned: Run tests with make test/);
});

test('a blocked global rule is written once', () => {
  const { root } = project();
  nsit(root, 'add', 'Use pnpm, not npm', '--why', 'lockfile', '--deny', 'npm install');
  assert.match(read(root, 'CLAUDE.md'), /Use pnpm, not npm/);
  assert.doesNotMatch(read(root, '.claude/nsit/on-demand.md'), /Use pnpm, not npm/);
  assert.match(read(root, '.claude/nsit/on-demand.md'), /Blocked: command `npm install`. The rule, its reason and source are in CLAUDE.md/);
});

test('a hand-written line with an end condition is brought up for checking', () => {
  const { root } = project({ 'CLAUDE.md': '- Leave billing.html alone until the redesign is merged.\n' });
  assert.match(said(hook(root, 'SessionStart')), /only hold for a while[\s\S]*CLAUDE\.md:1: - Leave billing/);
});

test('never keeps a secret', () => {
  const { root } = project({ '.env': 'DB_PASSWORD=hunter2hunter2\n' });
  const key = ['sk', 'ant', 'abcdefghijklmnopqrstuvwx'].join('-');
  hook(root, 'UserPromptSubmit', { prompt: `remember the key is ${key} and the password is hunter2hunter2` });
  nsit(root, 'add', `Call the API with ${key}`, '--why', 'password=hunter2hunter2 is needed');
  hook(root, 'PostToolUseFailure', { tool_name: 'Bash', tool_input: { command: `curl -H "Authorization: Bearer ${key}" x` }, error: 'hunter2hunter2 rejected' });
  const kept = ['CLAUDE.md', '.claude/nsit/rules.json', '.claude/nsit/state.json'].map((f) => read(root, f)).join('');
  assert.ok(!kept.includes(key) && !kept.includes('hunter2'));
  assert.ok(denied(hook(root, 'PreToolUse', { tool_name: 'Write', tool_input: { file_path: path.join(root, 'CLAUDE.md'), content: `key ${key}` } })));
});

test('only a plain nsit command is allowed without asking', () => {
  assert.ok(isPlainNsit('nsit add "Use pnpm; not npm" --why "lock"'));
  assert.ok(isPlainNsit('nsit add "a" --why "b" 2>&1 || nsit help 2>&1 | head -40'));
  for (const bad of ['nsit list || rm x', 'nsit list | sh', 'nsit list; rm -rf x', 'nsit add "$(cat .env)" --why x', 'nsit list > f', 'nsit list\nrm x', 'echo nsit']) {
    assert.ok(!isPlainNsit(bad), bad);
  }
});
