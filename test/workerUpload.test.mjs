import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/worker.mjs';
import { createDatabase, createBucket, d1 } from './helpers/workerFixture.mjs';

const BASE_URL = 'https://pages.example.test';
const bundleFiles = [{
  path: 'index.html',
  content: Buffer.from('<html><body>Document body</body></html>', 'utf8').toString('base64'),
  encoding: 'base64',
}];

function fixture(t) {
  const db = createDatabase();
  t.after(() => db.close());
  db.prepare('INSERT INTO categories (category_id, name, created_at) VALUES (?, ?, ?)').run('reports', 'Reports', '2026-01-01');
  const bucket = createBucket();
  const env = {
    PAGES_DB: d1(db),
    PAGES_BUCKET: bucket,
    PAGES_API_TOKEN: 'token',
    SESSION_SECRET: 'secret',
    BASE_URL,
    GOOGLE_CLIENT_ID: 'client',
    GOOGLE_CLIENT_SECRET: 'secret',
    ALLOWED_EMAILS: 'tester@example.com',
  };
  const call = (path, options) => worker.fetch(new Request(BASE_URL + path, options), env, { waitUntil() {} });
  const upload = (body) => call('/api/pages', {
    method: 'POST',
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { bucket, call, upload };
}

async function readRevisionMeta(bucket, id) {
  const object = await bucket.get(`pages/${id}.json`);
  assert.ok(object, `revision meta for ${id} exists`);
  return JSON.parse(await object.text());
}

test('private upload returns a view URL that opens the uploaded bundle without authentication', { timeout: 60_000 }, async (t) => {
  const { call, upload } = fixture(t);

  const response = await upload({ private: true, entrypoint: 'index.html', files: bundleFiles });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.title, '(제목 없음)');
  assert.match(body.viewUrl, /^https:\/\/pages\.example\.test\/v\/[^/]+\/$/);

  const view = await call(new URL(body.viewUrl).pathname);
  assert.equal(view.status, 200);
  assert.equal(await view.text(), '<html><body>Document body</body></html>');
});

test('re-upload preserves an omitted or blank title and accepts a new title', { timeout: 60_000 }, async (t) => {
  const { call, upload } = fixture(t);
  const doc = 'titled-doc';
  const documentTitle = async () => {
    const response = await call(`/api/documents/${doc}`);
    assert.equal(response.status, 200);
    return (await response.json()).title;
  };

  const first = await upload({ doc, category: 'Reports', title: '첫 제목', entrypoint: 'index.html', files: bundleFiles });
  assert.equal(first.status, 201);

  const inherited = await upload({ doc, entrypoint: 'index.html', files: bundleFiles });
  assert.equal(inherited.status, 201);
  assert.equal(await documentTitle(), '첫 제목');
  assert.equal((await inherited.json()).title, '첫 제목');

  const blank = await upload({ doc, title: '   ', entrypoint: 'index.html', files: bundleFiles });
  assert.equal(blank.status, 201);
  assert.equal((await blank.json()).title, '첫 제목');
  assert.equal(await documentTitle(), '첫 제목');

  const renamed = await upload({ doc, title: '새 제목', entrypoint: 'index.html', files: bundleFiles });
  assert.equal(renamed.status, 201);
  assert.equal((await renamed.json()).title, '새 제목');
  assert.equal(await documentTitle(), '새 제목');
});

test('a new document uploaded without a title uses the default title', { timeout: 60_000 }, async (t) => {
  const { call, upload } = fixture(t);
  const response = await upload({ doc: 'untitled-doc', category: 'Reports', entrypoint: 'index.html', files: bundleFiles });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).title, '(제목 없음)');

  const document = await call('/api/documents/untitled-doc');
  assert.equal(document.status, 200);
  assert.equal((await document.json()).title, '(제목 없음)');
});

test('re-upload inherits the previous revision privacy when private is omitted', { timeout: 60_000 }, async (t) => {
  const { bucket, call, upload } = fixture(t);

  const first = await upload({ doc: 'shared-doc', category: 'Reports', private: true, entrypoint: 'index.html', files: bundleFiles });
  assert.equal(first.status, 201);
  assert.equal((await first.json()).private, true);

  const inherited = await upload({ doc: 'shared-doc', entrypoint: 'index.html', files: bundleFiles });
  assert.equal(inherited.status, 201);
  const inheritedBody = await inherited.json();
  assert.equal(inheritedBody.private, true);
  assert.equal((await readRevisionMeta(bucket, inheritedBody.id)).private, true);

  const denied = await call('/d/shared-doc/');
  assert.equal(denied.status, 302);
  assert.match(denied.headers.get('Location') || '', /^\/auth\/google/);

  const opened = await upload({ doc: 'shared-doc', private: false, entrypoint: 'index.html', files: bundleFiles });
  assert.equal(opened.status, 201);
  const openedBody = await opened.json();
  assert.equal(openedBody.private, false);
  assert.equal((await readRevisionMeta(bucket, openedBody.id)).private, false);

  const visible = await call('/d/shared-doc/');
  assert.equal(visible.status, 200);

  const reInherited = await upload({ doc: 'shared-doc', entrypoint: 'index.html', files: bundleFiles });
  assert.equal(reInherited.status, 201);
  assert.equal((await reInherited.json()).private, false);
});

test('a new document uploaded without private stays public', { timeout: 60_000 }, async (t) => {
  const { call, upload } = fixture(t);

  const response = await upload({ doc: 'fresh-doc', category: 'Reports', entrypoint: 'index.html', files: bundleFiles });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.private, false);
  assert.equal('viewUrl' in body, false);

  const visible = await call('/d/fresh-doc/');
  assert.equal(visible.status, 200);
});
