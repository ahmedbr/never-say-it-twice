'use strict';
// Entry point for every hook: reads the event from stdin, prints the answer. Never breaks a session.
const { handle } = require('../lib/hooks');

let data = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { data += chunk; });
process.stdin.on('end', () => {
  try {
    const out = handle(JSON.parse(data));
    if (out) process.stdout.write(JSON.stringify(out));
  } catch (e) {
    process.stderr.write(`nsit hook: ${e.message}\n`);
  }
});
