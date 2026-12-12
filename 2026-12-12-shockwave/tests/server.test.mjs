import test from 'node:test';
import assert from 'node:assert/strict';
import { serve, resolvePath } from '../src/server.js';

test('resolvePath only serves web/, src/, examples/ and blocks traversal', () => {
  assert.ok(resolvePath('/web/app.js').endsWith('web/app.js'));
  assert.ok(resolvePath('/src/sim.js'));
  for (const p of ['/../../etc/passwd', '/web/../../etc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/package.json', '/tests/cli.test.mjs', '/web/%00x', '/%E0%A4%A']) assert.equal(resolvePath(p), null, p);
});

test('HTTP: redirect, page, module, 403, 404, 405', async () => {
  const srv = await serve(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const r0 = await fetch(base + '/', { redirect: 'manual' });
    assert.equal(r0.status, 302);
    const r1 = await fetch(base + '/web/');
    assert.equal(r1.status, 200); assert.match(await r1.text(), /Shockwave/);
    const r2 = await fetch(base + '/src/idm.js');
    assert.match(r2.headers.get('content-type'), /javascript/);
    assert.equal((await fetch(base + '/package.json')).status, 403);
    assert.equal((await fetch(base + '/web/nope.js')).status, 404);
    assert.equal((await fetch(base + '/web/', { method: 'POST' })).status, 405);
  } finally { srv.close(); }
});
