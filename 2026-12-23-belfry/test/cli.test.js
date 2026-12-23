import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bin = new URL('../bin/belfry.js', import.meta.url).pathname;
const run = (...a) => { const r = spawnSync(process.execPath, [bin, ...a], { encoding: 'utf8', timeout: 60000 }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const dir = mkdtempSync(join(tmpdir(), 'belfry-'));

test('each command works', () => {
  assert.match(run('help').out, /belfry search/);
  assert.match(run('search', 'bristol', '--stage', '8').out, /Bristol Surprise Major/);
  assert.match(run('info', 'Cambridge Surprise Major').out, /24365/);
  assert.match(run('prove', 'cambridge minor', '3(WHW)').out, /TRUE\. 720 rows/);
  assert.match(run('theorem', 'Grandsire Triples').out, /Impossible/);
  assert.match(run('find', '--standard', '--count-only').out, /147 methods/);
  assert.match(run('compose', 'plain bob minor', '--length', '361-720', '--calls', 'b').out, /None exists/);
  assert.match(run('audit', '--stage', '6').out, /5895 agree/);
  const wav = join(dir, 'a.wav'); const svg = join(dir, 'a.svg');
  assert.equal(run('ring', 'Plain Bob Doubles', '-o', wav, '--rows', '8').code, 0); assert.ok(statSync(wav).size > 1e5);
  assert.equal(run('line', 'Plain Bob Doubles', '-o', svg).code, 0); assert.match(readFileSync(svg, 'utf8'), /^<svg/);
});
test('JSON output parses', () => {
  for (const a of [['info', 'Stedman Triples'], ['prove', 'Plain Bob Minor', '5p'], ['compose', 'Plain Bob Minor', '--length', '720', '--count', '1'], ['theorem', 'Plain Bob Minor'], ['find', '--stage', '5', '--path', 'plain']]) JSON.parse(run(...a, '--json').out);
});
test('exit status 1 for "no", 2 with one clear line for bad input', () => {
  assert.equal(run('prove', 'plain bob minor', 'W').code, 1);
  for (const a of [[], ['nope'], ['info'], ['info', '99:-'], ['info', '6:17'], ['info', 'x', '--foo'], ['prove', 'plain bob minor', '3(p'], ['compose', 'plain bob minor'],
    ['compose', 'plain bob minor', '--length', '720-10'], ['find', '--stage', '99'], ['ring', 'plain bob minor', '-o', '/nonexistent/x.wav'], ['line', 'plain bob minor', '--bells', '9'], ['compose', 'plain bob minor', '--length', '720', '--parts', '0']]) {
    const r = run(...a); assert.equal(r.code, 2, a.join(' ')); assert.doesNotMatch(r.err, /at .*\.js:/, a.join(' '));
  }
});
