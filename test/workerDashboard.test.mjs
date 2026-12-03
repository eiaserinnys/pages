import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { createDatabase, createBucket, d1, seedDatabase, seedBucket } from './helpers/workerFixture.mjs';
import worker from '../src/worker.mjs';
import {
  DASHBOARD_HTML_PREVIEW_BYTES,
  dashboardQuery,
  getDashboardDocumentDetail,
  getDashboardPageDetail,
  listDashboardDocuments,
  listDashboardPages,
  setDashboardDocumentVisibility,
} from '../src/workerDashboard.mjs';

test('Worker dashboard query normalizes cursor, limit, and search', () => {
  const query = dashboardQuery(new Request('https://pages.example.test/api/dashboard/documents?cursor=-1&limit=999&q=%20Alpha%20'));
  assert.deepEqual(query, { cursor: 0, limit: 50, q: 'Alpha' });
});

test('Worker dashboard uses D1 cursor search and R2 range unfurl without migrations', async () => {
  const database = createDatabase();
  const bucket = createBucket();
  const env = {
    PAGES_DB: d1(database),
    PAGES_BUCKET: bucket,
    SESSION_SECRET: 'worker-session-secret',
    BASE_URL: 'https://pages.example.test',
  };
  seedDatabase(database);
  seedBucket(bucket);

  const first = await listDashboardDocuments(env, { cursor: 0, limit: 1, q: '' });
  assert.equal(first.total, 3);
  assert.deepEqual(first.items.map((item) => item.slug), ['alpha-doc']);
  assert.equal(first.items[0].private, true);
  assert.equal(first.items[0].url, 'https://pages.example.test/d/alpha-doc/');
  assert.match(first.items[0].viewUrl, /^https:\/\/pages\.example\.test\/v\//);
  assert.equal(first.nextCursor, 1);

  const second = await listDashboardDocuments(env, { cursor: first.nextCursor, limit: 1, q: '' });
  assert.deepEqual(second.items.map((item) => item.slug), ['percent-doc']);

  const literalWildcard = await listDashboardDocuments(env, { cursor: 0, limit: 24, q: '%' });
  assert.deepEqual(literalWildcard.items.map((item) => item.slug), ['percent-doc']);

  const pages = await listDashboardPages(env, { cursor: 0, limit: 24, q: 'alpha' });
  assert.equal(pages.total, 1);
  assert.equal(pages.items[0].id, 'ccc333ccc333');
  assert.equal(pages.items[0].private, false);
  assert.equal(pages.items[0].viewUrl, pages.items[0].url);

  const document = await getDashboardDocumentDetail(env, 'alpha-doc', 'https://pages.example.test');
  assert.equal(document.kind, 'documents');
  assert.equal(document.private, true);
  assert.match(document.viewUrl, /^https:\/\/pages\.example\.test\/v\//);
  assert.equal(document.unfurl.title, 'Alpha OG');
  assert.equal(document.unfurl.image, 'https://pages.example.test/d/alpha-doc/card.png');
  assert.deepEqual(document.revisions.map((revision) => revision.commentCount), [2, 0]);
  assert.equal(document.revisions[0].url, 'https://pages.example.test/d/alpha-doc/r/2/');

  const page = await getDashboardPageDetail(env, 'ccc333ccc333', 'https://pages.example.test');
  assert.equal(page.kind, 'pages');
  assert.equal(page.unfurl.title, 'One-off Alpha');
  assert.equal(page.url, 'https://pages.example.test/p/ccc333ccc333/');

  const htmlReads = bucket.reads.filter((read) => read.key.endsWith('.html'));
  assert.equal(htmlReads.length, 2);
  assert.deepEqual(htmlReads.map((read) => read.options), [
    { range: { offset: 0, length: DASHBOARD_HTML_PREVIEW_BYTES } },
    { range: { offset: 0, length: DASHBOARD_HTML_PREVIEW_BYTES } },
  ]);

  database.prepare('INSERT INTO documents (doc_id, slug, title, owner, latest_revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'doc-damaged',
    'damaged-doc',
    'Damaged Document',
    'writer',
    '999999999999',
    '2026-07-19T01:00:00Z',
    '2026-07-19T01:00:00Z',
  );
  database.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?, ?)').run(
    '999999999999',
    'doc-damaged',
    1,
    'published',
    '2026-07-19T01:00:00Z',
  );
  database.prepare('INSERT INTO documents (doc_id, slug, title, owner, latest_revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'anon-damaged',
    null,
    'Damaged Page',
    'api',
    '888888888888',
    '2026-07-19T01:00:00Z',
    '2026-07-19T01:00:00Z',
  );
  database.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?, ?)').run(
    '888888888888',
    'anon-damaged',
    1,
    'published',
    '2026-07-19T01:00:00Z',
  );
  bucket.putText('pages/999999999999.json', '{invalid');
  bucket.putText('pages/888888888888.json', '{invalid');

  const damagedDocuments = await listDashboardDocuments(env, { cursor: 0, limit: 24, q: 'damaged' });
  const damagedPages = await listDashboardPages(env, { cursor: 0, limit: 24, q: 'damaged' });
  assert.deepEqual(damagedDocuments.items, []);
  assert.deepEqual(damagedPages.items, []);
  assert.equal(damagedDocuments.nextCursor, null);
  assert.equal(damagedPages.nextCursor, null);
  const putCount = bucket.puts.length;
  assert.deepEqual(await setDashboardDocumentVisibility(env, 'damaged-doc', true), {
    status: 'invalid_metadata',
    invalidRevisionIds: ['999999999999'],
  });
  assert.equal(bucket.puts.length, putCount);
  database.close();
});

test('Worker routes protect and render the modern dashboard and detail APIs', async () => {
  const database = createDatabase();
  const bucket = createBucket();
  seedDatabase(database);
  seedBucket(bucket);
  const env = {
    PAGES_DB: d1(database),
    PAGES_BUCKET: bucket,
    PAGES_API_TOKEN: 'test-token',
    SESSION_SECRET: 'worker-session-secret',
    BASE_URL: 'https://pages.example.test',
    GOOGLE_CLIENT_ID: 'test-client',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    ALLOWED_EMAILS: 'tester@example.com',
  };
  const unauthenticated = await worker.fetch(
    new Request('https://pages.example.test/api/dashboard/documents/alpha-doc'),
    env,
    { waitUntil() {} },
  );
  assert.equal(unauthenticated.status, 302);
  assert.equal(unauthenticated.headers.get('location'), '/auth/google?returnTo=%2Fapi%2Fdashboard%2Fdocuments%2Falpha-doc');

  const unauthenticatedVisibility = await worker.fetch(
    new Request('https://pages.example.test/api/dashboard/documents/alpha-doc/visibility', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ private: true }),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(unauthenticatedVisibility.status, 302);

  const cookie = `pages.session=${signSession({ email: 'tester@example.com', exp: Math.floor(Date.now() / 1000) + 60 }, env.SESSION_SECRET)}`;
  const dashboard = await worker.fetch(
    new Request('https://pages.example.test/dashboard', { headers: { Cookie: cookie } }),
    env,
    { waitUntil() {} },
  );
  const dashboardHtml = await dashboard.text();
  assert.equal(dashboard.status, 200);
  assert.match(dashboardHtml, /data-detail-panel/);
  assert.match(dashboardHtml, /data-tab="documents"/);
  assert.doesNotMatch(dashboardHtml, /data-page-action/);

  const privateDocument = await worker.fetch(
    new Request('https://pages.example.test/api/dashboard/documents/alpha-doc/visibility', {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ private: true }),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(privateDocument.status, 200);
  assert.deepEqual(await privateDocument.json(), {
    slug: 'alpha-doc',
    private: true,
    revisionCount: 2,
    updatedRevisionIds: ['aaa111aaa111', 'eee555eee555'],
  });

  const privateDetail = await worker.fetch(
    new Request('https://pages.example.test/api/dashboard/documents/alpha-doc', { headers: { Cookie: cookie } }),
    env,
    { waitUntil() {} },
  );
  assert.deepEqual((await privateDetail.json()).revisions.map((revision) => revision.private), [true, true]);

  const gatedOldRevision = await worker.fetch(
    new Request('https://pages.example.test/d/alpha-doc/r/1/'),
    env,
    { waitUntil() {} },
  );
  assert.equal(gatedOldRevision.status, 302);

  const publicDocument = await worker.fetch(
    new Request('https://pages.example.test/api/dashboard/documents/alpha-doc/visibility', {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ private: false }),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(publicDocument.status, 200);

  const publicOldRevision = await worker.fetch(
    new Request('https://pages.example.test/d/alpha-doc/r/1/'),
    env,
    { waitUntil() {} },
  );
  assert.equal(publicOldRevision.status, 200);
  assert.match(await publicOldRevision.text(), /Alpha v1/);

  const detail = await worker.fetch(
    new Request('https://pages.example.test/api/dashboard/pages/ccc333ccc333', { headers: { Cookie: cookie } }),
    env,
    { waitUntil() {} },
  );
  assert.equal(detail.status, 200);
  assert.equal((await detail.json()).unfurl.title, 'One-off Alpha');

  const malformedSlug = await worker.fetch(
    new Request('https://pages.example.test/api/dashboard/documents/%E0%A4%A', { headers: { Cookie: cookie } }),
    env,
    { waitUntil() {} },
  );
  assert.equal(malformedSlug.status, 404);

  const deleted = await worker.fetch(
    new Request('https://pages.example.test/api/pages/ccc333ccc333', {
      method: 'DELETE',
      headers: { Cookie: cookie },
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(deleted.status, 204);

  const remaining = await listDashboardPages(env, { cursor: 0, limit: 24, q: '' });
  assert.equal(remaining.total, 1);
  assert.deepEqual(remaining.items.map((item) => item.id), ['ddd444ddd444']);
  assert.deepEqual(bucket.deletes.sort(), [
    'assets/ccc333ccc333/chart.svg',
    'pages/ccc333ccc333.html',
    'pages/ccc333ccc333.json',
  ]);
  database.close();
});

test('HEAD mirrors GET across Worker read routes and omits the response body', async () => {
  const database = createDatabase();
  const bucket = createBucket();
  seedDatabase(database);
  seedBucket(bucket);
  bucket.putJson('pages/aaa111aaa111.json', {
    id: 'aaa111aaa111',
    title: 'Alpha Report',
    private: false,
    reviewable: true,
  });

  const env = {
    PAGES_DB: d1(database),
    PAGES_BUCKET: bucket,
    PAGES_API_TOKEN: 'test-token',
    SESSION_SECRET: 'worker-session-secret',
    BASE_URL: 'https://pages.example.test',
    GOOGLE_CLIENT_ID: 'test-client',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    ALLOWED_EMAILS: 'tester@example.com',
  };
  const cookie = `pages.session=${signSession({ email: 'tester@example.com', exp: Math.floor(Date.now() / 1000) + 60 }, env.SESSION_SECRET)}`;
  const cases = [
    ['/', 200],
    ['/dashboard', 200],
    ['/dashboard/documents/alpha-doc', 200],
    ['/api/dashboard/documents', 200],
    ['/api/dashboard/pages', 200],
    ['/api/dashboard/documents/alpha-doc', 200],
    ['/api/dashboard/pages/ccc333ccc333', 200],
    ['/api/documents/alpha-doc', 200],
    ['/api/annotations/aaa111aaa111', 200],
    ['/auth/error', 403],
    ['/auth/logout', 302],
    ['/d/alpha-doc', 302],
    ['/d/alpha-doc/', 200],
    ['/d/alpha-doc/r/1', 302],
    ['/d/alpha-doc/r/1/', 200],
    ['/p/ccc333ccc333', 302],
    ['/p/ccc333ccc333/', 200],
    ['/p/ccc333ccc333/chart.svg', 200],
    ['/missing', 404],
  ];

  for (const [path, expectedStatus] of cases) {
    const headers = { Cookie: cookie };
    const getResponse = await worker.fetch(
      new Request(`https://pages.example.test${path}`, { headers }),
      env,
      { waitUntil() {} },
    );
    const headResponse = await worker.fetch(
      new Request(`https://pages.example.test${path}`, { method: 'HEAD', headers }),
      env,
      { waitUntil() {} },
    );

    assert.equal(getResponse.status, expectedStatus, `${path} GET status`);
    assert.equal(headResponse.status, getResponse.status, `${path} HEAD status`);
    assert.equal(headResponse.statusText, getResponse.statusText, `${path} statusText`);
    assert.deepEqual([...headResponse.headers], [...getResponse.headers], `${path} headers`);
    assert.equal(await headResponse.text(), '', `${path} body`);
    if (path === '/d/alpha-doc/' || path === '/p/ccc333ccc333/chart.svg') {
      assert.match(headResponse.headers.get('content-length'), /^[1-9][0-9]*$/, `${path} content-length`);
    }
    if (path === '/auth/logout') {
      assert.equal(headResponse.headers.getSetCookie().length, 3, `${path} set-cookie count`);
    }
  }

  const googleAuthHead = await worker.fetch(
    new Request('https://pages.example.test/auth/google?returnTo=%2Fdashboard', { method: 'HEAD' }),
    env,
    { waitUntil() {} },
  );
  assert.equal(googleAuthHead.status, 302);
  assert.equal(await googleAuthHead.text(), '');
  assert.deepEqual(
    googleAuthHead.headers.getSetCookie().map((cookie) => cookie.split('=', 1)[0]).sort(),
    ['pages.oauth_state', 'pages.return_to'],
  );

  database.close();
});

function signSession(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}


test('review UI reaches old and bundled revisions, refreshes tokens, and appends without lost comments', async () => {
  const database = createDatabase();
  const bucket = createBucket();
  seedDatabase(database); seedBucket(bucket);
  const env = { PAGES_DB: d1(database), PAGES_BUCKET: bucket, PAGES_API_TOKEN: 'test-token',
    SESSION_SECRET: 'secret', BASE_URL: 'https://pages.example.test', GOOGLE_CLIENT_ID: 'client',
    GOOGLE_CLIENT_SECRET: 'secret', ALLOWED_EMAILS: 'tester@example.com' };
  bucket.putJson('pages/aaa111aaa111.json', { id: 'aaa111aaa111', reviewable: true });
  bucket.putText('pages/aaa111aaa111.html', '<html><head><script>window.__PAGES_REVIEW__={"capabilityToken":"expired"};</script></head><body><h1>Report</h1></body></html>');
  const call = (path, options) => worker.fetch(new Request(env.BASE_URL + path, options), env, { waitUntil() {} });
  let config;
  for (const path of ['/p/aaa111aaa111/', '/d/alpha-doc/', '/d/alpha-doc/r/2/']) {
    const response = await call(path);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /attachShadow/);
    assert.match(html, /댓글 남기기/);
    assert.equal(html.split('window.__PAGES_REVIEW__=').length, 2);
    assert.doesNotMatch(html, /expired/);
    config = JSON.parse(html.match(/window\.__PAGES_REVIEW__=(.*?);/)[1]);
    assert.ok(Date.parse(config.expiresAt) > Date.now());
    assert.equal(Number(response.headers.get('content-length')), Buffer.byteLength(html));
  }
  database.prepare('INSERT INTO revision_assets VALUES (?,?,?,?,?,?)').run('ccc333ccc333','index.html','bundle/index.html','text/html; charset=utf-8',0,'2026-07-20T06:00:00Z');
  bucket.putText('bundle/index.html','<html><body>Bundle</body></html>');
  bucket.putJson('pages/ccc333ccc333.json',{id:'ccc333ccc333',reviewable:true});
  for (const path of ['/p/ccc333ccc333/', '/p/ccc333ccc333/index.html']) {
    assert.match(await (await call(path)).text(), /댓글 남기기/);
  }
  assert.doesNotMatch(await (await call('/p/ccc333ccc333/chart.svg')).text(), /댓글 남기기/);
  const headers = { 'Content-Type': 'application/json', [config.tokenHeader]: config.capabilityToken };
  const endpoint = '/api/annotations/aaa111aaa111';
  const post = (comment, extra = {}) => call(endpoint, { method: 'POST', headers, body: JSON.stringify(comment), ...extra });
  assert.equal((await post({id:'missing',comment:'x'}, {headers:{}})).status, 401);
  assert.equal((await post({id:'empty',comment:' '})).status, 400);
  const comments = [{id:'new-a',comment:'First <script>alert(1)</script>'}, {id:'new-b',comment:'Second'}];
  const results = await Promise.all(comments.map(c => post(c)));
  assert.deepEqual(results.map(r=>r.status), [201,201]);
  assert.equal((await post(comments[0])).status, 200);
  assert.equal((await post({...comments[0],comment:'overwrite'})).status, 409);
  const saved = await (await call(endpoint)).json();
  assert.equal(saved.comments.length,4);
  assert.equal(saved.comments.find(c=>c.id==='comment-1').body,'One');
  assert.equal(saved.comments.find(c=>c.id==='new-a').comment,comments[0].comment);
  bucket.putJson('pages/ccc333ccc333.json', {id:'ccc333ccc333',reviewable:true});
  assert.equal((await call('/api/annotations/ccc333ccc333', {method:'POST',headers,body:JSON.stringify(comments[0])})).status,401);
  const plain = await (await call('/d/alpha-doc/r/1/')).text();
  assert.doesNotMatch(plain,/attachShadow/);
  bucket.putJson('pages/aaa111aaa111.json', { id:'aaa111aaa111',reviewable:true,private:true });
  assert.equal((await call(endpoint)).status,401);
  assert.equal((await post({id:'private',comment:'no'})).status,201);
  assert.equal((await call('/p/aaa111aaa111/')).status,302);
  const cookie = `pages.session=${signSession({email:'tester@example.com',exp:Math.floor(Date.now()/1000)+60},env.SESSION_SECRET)}`;
  assert.equal((await post({id:'private-ok',comment:'Authenticated'}, {headers:{...headers,cookie}})).status,201);
  assert.equal((await call(endpoint,{headers:{cookie}})).status,200);
  assert.equal((await call(endpoint,{method:'PUT',headers,body:JSON.stringify({comments:[]})})).status,200);
  const expiredPayload = Buffer.from(JSON.stringify({typ:'pages.annotation',rev_id:'aaa111aaa111',exp:1})).toString('base64url');
  const expired = `${expiredPayload}.${createHmac('sha256',env.SESSION_SECRET).update(expiredPayload).digest('base64url')}`;
  assert.equal((await post({id:'expired',comment:'No'}, {headers:{...headers,cookie,[config.tokenHeader]:expired}})).status,401);
  database.close();
});
