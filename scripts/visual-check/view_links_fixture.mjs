import http from 'node:http';
import { createDatabase, createBucket, d1 } from '../../test/helpers/workerFixture.mjs';
import worker from '../../src/worker.mjs';

const database = createDatabase();
const bucket = createBucket();
const names = ['소울스트림과 에이전트', '서소영과 창작 실험', '엠버 앤 블레이드', '조사와 에세이', '공부와 생활', '크랙 캐릭터', 'LoL 전적 분석', '아주긴카테고리이름'.repeat(4) + '예시이름'];
const stamp = '2026-12-03T12:00:00.000Z';
for (const [index, name] of names.entries()) database.prepare('INSERT INTO categories VALUES (?, ?, ?)').run(`category-${index}`, name, `2026-12-03T12:00:${String(index).padStart(2, '0')}.000Z`);
for (let index = 0; index < 30; index += 1) {
  const id = index.toString(16).padStart(12, '0');
  const docId = `sample-${index}`;
  const slug = `sample-document-${index}`;
  const title = index === 0 ? '아주 긴 문서 제목을 가진 자료의 첫날 성과와 다음 달까지 누적 결과를 살펴보는 종합 보고서' : `예시 문서 ${index + 1} — 작업 기록과 결과`;
  database.prepare('INSERT INTO documents (doc_id, slug, title, owner, latest_revision, created_at, updated_at, category_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(docId, slug, title, 'api', id, stamp, `2026-12-${String(30-index).padStart(2,'0')}T12:00:00.000Z`, `category-${index % 7}`);
  database.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?, ?)').run(id, docId, 1, 'published', stamp);
  bucket.putJson(`pages/${id}.json`, { id, title, private: index % 2 === 0 });
  bucket.putText(`pages/${id}.html`, `<html><head><title>${title}</title><meta property="og:description" content="예시 문서의 내용을 살펴봅니다."></head></html>`);
}
const pageId = 'aaaaaaaaaaaa';
database.prepare('INSERT INTO documents (doc_id, slug, title, owner, latest_revision, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, ?, ?)').run('page-example', '단발 게시 예시', 'api', pageId, stamp, stamp);
database.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?, ?)').run(pageId, 'page-example', 1, 'published', stamp);
bucket.putJson(`pages/${pageId}.json`, { id: pageId, title: '단발 게시 예시' });
bucket.putText(`pages/${pageId}.html`, '<html><title>단발 게시 예시</title></html>');
const oldId = 'bbbbbbbbbbbb';
database.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?, ?)').run(oldId, 'sample-0', 2, 'published', stamp);
database.prepare('UPDATE revisions SET rev_number = 3 WHERE rev_id = ?').run('000000000000');
for (const [id, rev, source, created, expires, revoked] of [
  ['1111111111111111', '000000000000', 'dashboard', '2026-01-01T00:00:00.000Z', '2026-12-31T03:59:00.000Z', null],
  ['2222222222222222', '000000000000', 'publish', '2025-01-01T00:00:00.000Z', '2025-01-08T00:00:00.000Z', null],
  ['3333333333333333', '000000000000', 'dashboard', '2024-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', '2024-01-02T00:00:00.000Z'],
  ['4444444444444444', oldId, 'publish', '2023-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', null],
  ['5555555555555555', pageId, 'dashboard', '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', null],
]) database.prepare('INSERT INTO view_links VALUES (?, ?, ?, ?, ?, ?)').run(id, rev, source, created, expires, revoked);
bucket.putJson(`pages/${pageId}.json`, { id: pageId, title: '단발 게시 예시', private: true });
const env = { PAGES_DB: d1(database), PAGES_BUCKET: bucket, PAGES_API_TOKEN: 'test-token', SESSION_SECRET: 'probe-session-secret', GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', ALLOWED_EMAILS: 'tester@example.com' };
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const url = `http://127.0.0.1:${server.address().port}${req.url}`;
  env.BASE_URL = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, ...(body.length ? { body, duplex: 'half' } : {}) }), env, { waitUntil() {} });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) { res.writeHead(500); res.end(String(error)); }
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
