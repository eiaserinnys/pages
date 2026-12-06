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
  return { bucket, env, call, upload };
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

const UPLOAD_ID = 'upload-card2262';

function putFile(call, path, bytes, headers = { Authorization: 'Bearer token' }) {
  return call(`/api/uploads/${UPLOAD_ID}/${path}`, {
    method: 'PUT',
    headers: { ...headers, 'content-length': String(bytes.byteLength) },
    body: bytes,
  });
}

test('files uploaded one by one with PUT are published by a small POST and served byte for byte', { timeout: 60_000 }, async (t) => {
  const { call, upload } = fixture(t);
  const binary = Uint8Array.from({ length: 256 }, (_, index) => index);
  const nested = new TextEncoder().encode('{"ok":true}');

  const putBinary = await putFile(call, 'assets/blob.bin', binary);
  assert.equal(putBinary.status, 201);
  assert.deepEqual(await putBinary.json(), { path: 'assets/blob.bin', size: 256 });
  assert.equal((await putFile(call, 'data/info.json', nested)).status, 201);

  const response = await upload({
    doc: 'streamed-doc',
    category: 'Reports',
    entrypoint: 'index.html',
    uploadId: UPLOAD_ID,
    files: [
      ...bundleFiles,
      { path: 'assets/blob.bin', contentType: 'application/octet-stream', uploaded: true },
      { path: 'data/info.json', contentType: 'application/json', uploaded: true },
    ],
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.revNumber, 1);

  const blob = await call(`/d/streamed-doc/r/1/assets/blob.bin`);
  assert.equal(blob.status, 200);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), binary);
  const data = await call(`/d/streamed-doc/r/1/${'data/info.json'}`);
  assert.equal(data.status, 200);
  assert.equal(await data.text(), '{"ok":true}');
});

test('an uploaded entry that was never put is rejected and does not consume a revision number', { timeout: 60_000 }, async (t) => {
  const { upload } = fixture(t);
  const doc = 'unfinished-doc';

  const missing = await upload({
    doc, category: 'Reports', entrypoint: 'index.html', uploadId: UPLOAD_ID,
    files: [...bundleFiles, { path: 'never/put.bin', uploaded: true }],
  });
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).error, /never\/put\.bin/);

  const ok = await upload({ doc, category: 'Reports', entrypoint: 'index.html', files: bundleFiles });
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).revNumber, 1);
});

test('a failed R2 write does not consume a revision number', { timeout: 60_000 }, async (t) => {
  const { bucket, env, upload } = fixture(t);
  const doc = 'flaky-doc';
  env.PAGES_BUCKET = {
    get: (...args) => bucket.get(...args),
    head: (...args) => bucket.head(...args),
    delete: (...args) => bucket.delete(...args),
    put: (key, ...rest) => {
      if (key.startsWith('bundles/')) throw new Error('simulated R2 failure');
      return bucket.put(key, ...rest);
    },
  };
  const failed = await upload({ doc, category: 'Reports', entrypoint: 'index.html', files: bundleFiles });
  assert.ok(failed.status >= 400);

  env.PAGES_BUCKET = bucket;
  const ok = await upload({ doc, category: 'Reports', entrypoint: 'index.html', files: bundleFiles });
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).revNumber, 1);
});

test('PUT upload requires the bearer token and a safe path', { timeout: 60_000 }, async (t) => {
  const { call } = fixture(t);
  const bytes = new TextEncoder().encode('x');

  assert.equal((await putFile(call, 'a.txt', bytes, {})).status, 401);
  assert.equal((await putFile(call, '..%2Fb.txt', bytes)).status, 400);
  assert.equal((await putFile(call, 'a%2F..%2Fb.txt', bytes)).status, 400);
});
