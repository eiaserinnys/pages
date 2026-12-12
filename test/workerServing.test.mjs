import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/worker.mjs';
import { createDatabase, createBucket, d1, seedDatabase, seedBucket } from './helpers/workerFixture.mjs';

const BASE_URL = 'https://pages.example.test';

function fixture(t) {
  const db = createDatabase();
  t.after(() => db.close());
  seedDatabase(db);
  const bucket = createBucket();
  seedBucket(bucket);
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
  const call = (path) => worker.fetch(new Request(BASE_URL + path), env, { waitUntil() {} });
  return { bucket, call };
}

const rangeFiles = [
  { path: 'index.html', content: Buffer.from('<html><body>Range page</body></html>').toString('base64'), encoding: 'base64' },
  { path: 'film.mp4', content: Buffer.from('0123456789').toString('base64'), encoding: 'base64', contentType: 'video/mp4' },
];

function rangeFixture(t) {
  const db = createDatabase();
  t.after(() => db.close());
  const env = {
    PAGES_DB: d1(db),
    PAGES_BUCKET: createBucket(),
    PAGES_API_TOKEN: 'token',
    SESSION_SECRET: 'secret',
    BASE_URL,
    GOOGLE_CLIENT_ID: 'client',
    GOOGLE_CLIENT_SECRET: 'secret',
    ALLOWED_EMAILS: 'tester@example.com',
  };
  const call = (path, options) => worker.fetch(new Request(BASE_URL + path, options), env, { waitUntil() {} });
  const upload = async (body) => {
    const response = await call('/api/pages', {
      method: 'POST',
      headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ entrypoint: 'index.html', files: rangeFiles, ...body }),
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  return { call, upload };
}

test('unknown document slug returns 404', { timeout: 60_000 }, async (t) => {
  const { call } = fixture(t);
  assert.equal((await call('/d/no-such-doc/')).status, 404);
  assert.equal((await call('/d/no-such-doc')).status, 404);
});

test('page without revision meta returns 404', { timeout: 60_000 }, async (t) => {
  const { call } = fixture(t);
  assert.equal((await call('/p/123456789abc/')).status, 404);
});

test('legacy page without a bundle is served from its stored html', { timeout: 60_000 }, async (t) => {
  const { bucket, call } = fixture(t);
  const page = await call('/p/eee555eee555/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Alpha v1/);

  bucket.putText('pages/fff666fff666.html', '<html><body>Percent legacy</body></html>');
  const stable = await call('/d/percent-doc/');
  assert.equal(stable.status, 200);
  assert.match(await stable.text(), /Percent legacy/);
  assert.equal((await call('/d/percent-doc/missing.css')).status, 404);
});

test('private document API rejects anonymous readers', { timeout: 60_000 }, async (t) => {
  const { call } = fixture(t);
  const denied = await call('/api/documents/alpha-doc');
  assert.equal(denied.status, 401);
  const open = await call('/api/documents/beta-doc');
  assert.equal(open.status, 200);
  assert.equal((await open.json()).title, 'Beta Report');
});

test('bundle files answer single byte ranges with 206', { timeout: 60_000 }, async (t) => {
  const { call, upload } = rangeFixture(t);
  const { id } = await upload({});
  for (const [header, body, contentRange] of [
    ['bytes=2-5', '2345', 'bytes 2-5/10'],
    ['bytes=7-', '789', 'bytes 7-9/10'],
    ['bytes=-3', '789', 'bytes 7-9/10'],
    ['bytes=8-99', '89', 'bytes 8-9/10'],
  ]) {
    const response = await call(`/p/${id}/film.mp4`, { headers: { Range: header } });
    assert.equal(response.status, 206, header);
    assert.equal(response.headers.get('content-range'), contentRange, header);
    assert.equal(response.headers.get('content-length'), String(body.length), header);
    assert.equal(response.headers.get('accept-ranges'), 'bytes', header);
    assert.equal(await response.text(), body, header);
  }
});

test('a start at or beyond the file size gets 416 with the full size', { timeout: 60_000 }, async (t) => {
  const { call, upload } = rangeFixture(t);
  const { id } = await upload({});
  const response = await call(`/p/${id}/film.mp4`, { headers: { Range: 'bytes=10-' } });
  assert.equal(response.status, 416);
  assert.equal(response.headers.get('content-range'), 'bytes */10');
});

test('absent, malformed, multiple and If-Range requests get the whole file', { timeout: 60_000 }, async (t) => {
  const { call, upload } = rangeFixture(t);
  const { id } = await upload({});
  const asset = `/p/${id}/film.mp4`;
  const ignored = [
    {},
    { headers: { Range: 'bytes=5-2' } },
    { headers: { Range: 'bytes=0-1,4-5' } },
    { headers: { Range: 'bytes=0-1', 'If-Range': '"etag"' } },
  ];
  for (const options of ignored) {
    const response = await call(asset, options);
    assert.equal(response.status, 200, JSON.stringify(options.headers));
    assert.equal(response.headers.get('content-length'), '10', JSON.stringify(options.headers));
    assert.equal(response.headers.get('accept-ranges'), 'bytes', JSON.stringify(options.headers));
    assert.equal(await response.text(), '0123456789', JSON.stringify(options.headers));
  }
  const head = await call(asset, { method: 'HEAD', headers: { Range: 'bytes=0-1' } });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), '10');
  assert.equal(head.headers.get('accept-ranges'), 'bytes');
  assert.equal(await head.text(), '');
});

test('review-window HTML is served whole without Accept-Ranges', { timeout: 60_000 }, async (t) => {
  const { call, upload } = rangeFixture(t);
  const { id } = await upload({ reviewable: true });
  const response = await call(`/p/${id}/`, { headers: { Range: 'bytes=0-1' } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('accept-ranges'), null);
  const body = await response.text();
  assert.match(body, /Range page/);
  assert.match(body, /window\.__PAGES_REVIEW__/);
});
