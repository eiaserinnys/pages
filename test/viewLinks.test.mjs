import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/worker.mjs';
import { signToken } from '../src/signedTokens.mjs';
import { createDatabase, createBucket, d1 } from './helpers/workerFixture.mjs';

const base = 'https://pages.example.test';
const files = [
  { path: 'index.html', content: Buffer.from('<html>hello</html>').toString('base64'), encoding: 'base64' },
  { path: 'asset.txt', content: Buffer.from('asset').toString('base64'), encoding: 'base64' },
];

async function fixture(t) {
  const db = createDatabase();
  t.after(() => db.close());
  db.prepare('INSERT INTO categories (category_id, name, created_at) VALUES (?, ?, ?)').run('reports', 'Reports', '2026-01-01');
  const env = { PAGES_DB: d1(db), PAGES_BUCKET: createBucket(), PAGES_API_TOKEN: 'token', SESSION_SECRET: 'secret', BASE_URL: base, GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', ALLOWED_EMAILS: 'tester@example.com' };
  const token = await signToken({ email: 'tester@example.com', exp: Math.floor(Date.now() / 1000) + 3600 }, env.SESSION_SECRET);
  const auth = { Cookie: `pages.session=${token}` };
  const call = (path, options = {}) => worker.fetch(new Request(base + path, options), env, { waitUntil() {} });
  const upload = async (body) => {
    const response = await call('/api/pages', { method: 'POST', headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' }, body: JSON.stringify({ entrypoint: 'index.html', files, ...body }) });
    assert.equal(response.status, 201);
    return response.json();
  };
  const issue = (path, days = 7, headers = auth) => call(path + '/view-links', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ days }) });
  const detail = async (path) => (await call(path, { headers: auth })).json();
  return { db, env, auth, call, upload, issue, detail };
}

for (const kind of ['documents', 'pages']) {
  test(`dashboard issues and revokes ${kind} links`, { timeout: 60_000 }, async (t) => {
    const f = await fixture(t);
    const uploaded = await f.upload({ private: true, ...(kind === 'documents' ? { doc: 'private-doc', category: 'Reports' } : {}) });
    const path = `/api/dashboard/${kind}/${kind === 'documents' ? 'private-doc' : uploaded.id}`;
    assert.equal((await f.issue(path, 2)).status, 400);
    assert.equal((await f.issue(path, 7, {})).status, 401);
    assert.equal((await f.issue(path, 7, { Authorization: 'Bearer token' })).status, 401);
    const response = await f.issue(path, 30);
    assert.equal(response.status, 201);
    const link = await response.json();
    assert.equal(link.source, 'dashboard');
    assert.equal(Date.parse(link.expiresAt) - Date.parse(link.createdAt), 30 * 86400 * 1000);
    assert.equal((await f.call(new URL(link.url).pathname)).status, 200);
    const links = (await f.detail(path)).viewLinks;
    assert.equal(links[0].url, link.url);
    const other = await (await f.issue(path, 1)).json();
    assert.equal((await f.call(`/api/dashboard/view-links/${link.id}`, { method: 'DELETE' })).status, 401);
    const revoke = () => f.call(`/api/dashboard/view-links/${link.id}`, { method: 'DELETE', headers: f.auth });
    const revoked = await (await revoke()).json();
    assert.equal(revoked.status, 'revoked');
    assert.equal(revoked.url, null);
    assert.deepEqual(await (await revoke()).json(), revoked);
    assert.equal((await f.call(new URL(link.url).pathname)).status, 410);
    assert.equal((await f.call(new URL(link.url).pathname + 'asset.txt')).status, 410);
    assert.equal((await f.call(new URL(other.url).pathname)).status, 200);
    assert.equal((await f.detail(path)).viewLinks.find((item) => item.id === link.id).status, 'revoked');
    assert.equal((await f.call('/api/dashboard/view-links/0000000000000000', { method: 'DELETE', headers: f.auth })).status, 404);
    const publicUpload = await f.upload({ private: false, ...(kind === 'documents' ? { doc: 'public-doc', category: 'Reports' } : {}) });
    const publicPath = `/api/dashboard/${kind}/${kind === 'documents' ? 'public-doc' : publicUpload.id}`;
    assert.equal((await f.issue(publicPath)).status, 409);
    assert.deepEqual((await f.detail(publicPath)).viewLinks, []);
  });
}

test('publishing, old tokens, expiry and revisions', { timeout: 60_000 }, async (t) => {
  const f = await fixture(t);
  const first = await f.upload({ private: true, doc: 'revisions', category: 'Reports' });
  const path = '/api/dashboard/documents/revisions';
  const original = (await f.detail(path)).viewLinks[0];
  assert.equal(original.source, 'publish');
  assert.equal(original.url, first.viewUrl);
  assert.equal(Date.parse(original.expiresAt) - Date.parse(original.createdAt), 7 * 86400 * 1000);
  assert.equal((await f.call(new URL(first.viewUrl).pathname)).status, 200);
  const now = Math.floor(Date.now() / 1000);
  const missing = await signToken({ typ: 'pages.view', rev: first.id, exp: now + 60, lid: '0000000000000000' }, f.env.SESSION_SECRET);
  const mismatch = await signToken({ typ: 'pages.view', rev: 'ffffffffffff', exp: now + 60, lid: original.id }, f.env.SESSION_SECRET);
  assert.equal((await f.call(`/v/${missing}/`)).status, 404);
  assert.equal((await f.call(`/v/${mismatch}/`)).status, 404);
  const legacy = await signToken({ typ: 'pages.view', rev: first.id, exp: now + 60 }, f.env.SESSION_SECRET);
  const expired = await signToken({ typ: 'pages.view', rev: first.id, exp: now - 60 }, f.env.SESSION_SECRET);
  assert.equal((await f.call(`/v/${legacy}/`)).status, 200);
  assert.equal((await f.call(`/v/${expired}/`)).status, 410);
  assert.equal((await f.call(`/v/${legacy}x/`)).status, 404);
  await f.call('/api/dashboard/documents', { headers: f.auth });
  await f.call('/api/dashboard/pages', { headers: f.auth });
  await f.detail(path);
  assert.equal((await f.detail(path)).viewLinks.length, 1);
  f.db.prepare('UPDATE view_links SET expires_at = ? WHERE link_id = ?').run('2020-01-01T00:00:00.000Z', original.id);
  await f.upload({ doc: 'revisions' });
  const old = (await f.detail(path)).viewLinks.find((link) => link.id === original.id);
  assert.equal(old.latest, false);
  assert.equal(old.status, 'expired');
});

test('private bundle assets refuse anonymous ranges and serve ranged view links', { timeout: 60_000 }, async (t) => {
  const f = await fixture(t);
  const uploaded = await f.upload({ private: true });
  const pageAsset = `/p/${uploaded.id}/asset.txt`;
  const refused = await f.call(pageAsset, { headers: { Range: 'bytes=0-1' } });
  assert.equal(refused.status, (await f.call(pageAsset)).status);
  assert.notEqual(refused.status, 206);
  const response = await f.call(new URL(uploaded.viewUrl).pathname + 'asset.txt', { headers: { Range: 'bytes=0-1' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 0-1/5');
  assert.equal(response.headers.get('content-length'), '2');
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('x-robots-tag'), 'noindex');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(await response.text(), 'as');
});
