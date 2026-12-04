import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import worker from '../src/worker.mjs';
import { createDatabase, createBucket, d1, seedDatabase, seedBucket } from './helpers/workerFixture.mjs';

const base = 'https://pages.example.test';
function fixture(t) {
  const db = createDatabase();
  t.after(() => db.close());
  const bucket = createBucket();
  seedDatabase(db);
  seedBucket(bucket);
  const env = { PAGES_DB: d1(db), PAGES_BUCKET: bucket, PAGES_API_TOKEN: 'token', SESSION_SECRET: 'secret', BASE_URL: base, GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', ALLOWED_EMAILS: 'tester@example.com' };
  const encoded = Buffer.from(JSON.stringify({ email: 'tester@example.com', exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url');
  const signature = createHmac('sha256', env.SESSION_SECRET).update(encoded).digest('base64url');
  const cookie = `pages.session=${encoded}.${signature}`;
  const call = (path, { method = 'GET', body, auth = 'token' } = {}) => worker.fetch(new Request(base + path, {
    method, headers: { ...(auth === 'token' ? { Authorization: 'Bearer token' } : auth === 'cookie' ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env, { waitUntil() {} });
  return { db, env, call, cookie };
}
async function create(call, name) {
  const response = await call('/api/categories', { method: 'POST', body: { name } });
  assert.equal(response.status, 201);
  return (await response.json()).category;
}

test('category management counts documents and moves them to uncategorized on deletion', { timeout: 60_000 }, async (t) => {
  const { call } = fixture(t);
  const first = await create(call, 'First');
  await new Promise((resolve) => setTimeout(resolve, 3));
  const second = await create(call, 'Second');
  let data = await (await call('/api/categories')).json();
  assert.deepEqual(data.categories.map(({ name, documentCount }) => [name, documentCount]), [['First', 0], ['Second', 0]]);
  assert.equal(data.totalCount, 3);
  assert.equal((await call('/api/categories', { method: 'POST', body: { name: 'first' } })).status, 409);
  assert.equal((await call('/api/categories', { method: 'POST', body: { name: '미분류' } })).status, 400);
  assert.equal((await call(`/api/categories/${second.id}`, { method: 'PATCH', body: { name: 'Renamed' } })).status, 200);
  data = await (await call('/api/categories')).json();
  assert.equal(data.categories[1].name, 'Renamed');
  await call('/api/documents/alpha-doc/category', { method: 'PUT', body: { categoryId: first.id } });
  const deleted = await call(`/api/categories/${first.id}`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  assert.equal((await deleted.json()).movedCount, 1);
  data = await (await call('/api/categories')).json();
  assert.equal(data.uncategorizedCount, 3);
  const list = await (await call('/api/dashboard/documents?category=uncategorized', { auth: 'cookie' })).json();
  assert.ok(list.items.some((item) => item.slug === 'alpha-doc' && item.category === null));
});

test('assignment filters documents without changing updatedAt', { timeout: 60_000 }, async (t) => {
  const { call } = fixture(t);
  const category = await create(call, 'Reports');
  const before = await (await call('/api/dashboard/documents/alpha-doc', { auth: 'cookie' })).json();
  let response = await call('/api/documents/alpha-doc/category', { method: 'PUT', body: { categoryId: category.id } });
  assert.deepEqual(await response.json(), { slug: 'alpha-doc', category: { id: category.id, name: 'Reports' }, changed: true });
  let list = await (await call(`/api/dashboard/documents?category=${category.id}&q=Alpha`, { auth: 'cookie' })).json();
  assert.equal(list.total, 1);
  assert.deepEqual(list.items[0].category, { id: category.id, name: 'Reports' });
  assert.equal(list.items[0].updatedAt, before.updatedAt);
  assert.equal((await (await call('/api/categories')).json()).categories[0].documentCount, 1);
  assert.equal((await (await call('/api/dashboard/documents/alpha-doc', { auth: 'cookie' })).json()).category.id, category.id);
  response = await call('/api/documents/alpha-doc/category', { method: 'PUT', body: { categoryId: null } });
  assert.equal((await response.json()).changed, true);
  list = await (await call('/api/dashboard/documents?category=uncategorized', { auth: 'cookie' })).json();
  assert.ok(list.items.some((item) => item.slug === 'alpha-doc'));
  assert.equal((await call('/api/documents/missing-doc/category', { method: 'PUT', body: { categoryId: null } })).status, 404);
  assert.equal((await call('/api/documents/alpha-doc/category', { method: 'PUT', body: { categoryId: 'missing' } })).status, 400);
});

test('categories require a bearer token or session and return JSON 401', { timeout: 60_000 }, async (t) => {
  const { call } = fixture(t);
  const denied = await call('/api/categories', { auth: 'none' });
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get('content-type'), /application\/json/);
  assert.equal((await call('/api/categories')).status, 200);
  assert.equal((await call('/api/categories', { auth: 'cookie' })).status, 200);
});

test('upload category is validated, assigned, and preserved when omitted', { timeout: 60_000 }, async (t) => {
  const { call } = fixture(t);
  const category = await create(call, 'Reports');
  const upload = (body) => call('/api/pages', { method: 'POST', body: { html: '<html><body>Report</body></html>', ...body } });
  let response = await upload({ doc: 'fresh-report', category: 'reports' });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).category, 'Reports');
  const list = await (await call(`/api/dashboard/documents?category=${category.id}`, { auth: 'cookie' })).json();
  assert.ok(list.items.some((item) => item.slug === 'fresh-report'));
  response = await upload({ doc: 'fresh-report' });
  assert.equal((await response.json()).category, 'Reports');
  response = await upload({ doc: 'fresh-report', category: 'Unknown' });
  assert.equal(response.status, 400);
  assert.ok(JSON.stringify(await response.json()).includes('Reports'));
  assert.equal((await upload({ category: 'Reports' })).status, 400);
});

test('a new document without a category is rejected with available categories and is not created', { timeout: 60_000 }, async (t) => {
  const { call } = fixture(t);
  await create(call, 'Reports');
  const upload = (body) => call('/api/pages', { method: 'POST', body: { html: '<html><body>Report</body></html>', ...body } });

  const rejected = await upload({ doc: 'new-report' });
  assert.equal(rejected.status, 400);
  const error = await rejected.json();
  assert.ok(error.error.startsWith('새 문서는 카테고리를 정해야 합니다.'));
  const reports = error.categories.find((category) => category.name === 'Reports');
  assert.ok(reports);
  assert.equal(typeof reports.documentCount, 'number');

  const created = await upload({ doc: 'new-report', category: 'Reports' });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).revNumber, 1);
});

test('TSV assignment creates categories in order, reports missing slug, and is idempotent', { timeout: 60_000 }, async (t) => {
  const { env } = fixture(t);
  const { assignCategories } = await import('../scripts/assign-categories.mjs');
  const fetch = (url, options) => worker.fetch(new Request(url, options), env, { waitUntil() {} });
  const options = { tsv: 'slug\tcategory\tignored\nalpha-doc\tAlpha\tx\nbeta-doc\tBeta\tx\npercent-doc\tAlpha\tx\nmissing-doc\tBeta\tx\n', baseUrl: base, token: 'token', order: ['Beta', 'Alpha'], fetch };
  const first = await assignCategories(options);
  assert.deepEqual(first.created, ['Beta', 'Alpha']);
  assert.equal(first.changed, 3);
  assert.equal(first.failed.length, 1);
  assert.equal(first.failed[0].slug, 'missing-doc');
  assert.deepEqual(first.categories.map((item) => item.name), ['Beta', 'Alpha']);
  const second = await assignCategories(options);
  assert.equal(second.changed, 0);
  assert.equal(second.unchanged, 3);
  assert.equal(second.failed.length, 1);
});
