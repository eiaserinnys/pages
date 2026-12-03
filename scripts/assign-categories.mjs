import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function assignCategories({ tsv, baseUrl, token, order = [], fetch: send = globalThis.fetch }) {
  const lines = tsv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const headings = lines.shift().split('\t').map((value) => value.trim());
  const slugIndex = headings.indexOf('slug');
  const categoryIndex = headings.indexOf('category');
  if (slugIndex < 0 || categoryIndex < 0) throw new Error('TSV에 slug와 category 열이 필요합니다.');
  const rows = lines.filter((line) => line.trim()).map((line) => {
    const cells = line.split('\t');
    return { slug: (cells[slugIndex] || '').trim(), category: (cells[categoryIndex] || '').trim() };
  });
  const root = baseUrl.replace(/\/+$/, '');
  const call = async (path, method = 'GET', body) => {
    const response = await send(root + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  };
  const data = await call('/api/categories');
  const byName = new Map(data.categories.map((category) => [category.name.toLocaleLowerCase(), category]));
  const created = [];
  const failed = [];
  let changed = 0;
  let unchanged = 0;
  const names = [...order, ...rows.map((row) => row.category)].filter(Boolean);
  for (const name of names) {
    const key = name.toLocaleLowerCase();
    if (byName.has(key)) continue;
    try {
      const { category } = await call('/api/categories', 'POST', { name });
      byName.set(key, category);
      created.push(category.name);
    } catch (error) {
      failed.push({ slug: '', reason: `${name}: ${error.message}` });
    }
  }
  for (const row of rows) {
    const category = byName.get(row.category.toLocaleLowerCase());
    if (!row.slug || !category) {
      failed.push({ slug: row.slug, reason: 'slug 또는 카테고리를 찾을 수 없습니다.' });
      continue;
    }
    try {
      const result = await call(`/api/documents/${encodeURIComponent(row.slug)}/category`, 'PUT', { categoryId: category.id });
      if (result.changed) changed += 1; else unchanged += 1;
    } catch (error) { failed.push({ slug: row.slug, reason: error.message }); }
  }
  const final = await call('/api/categories');
  return { created, changed, unchanged, failed, categories: final.categories, uncategorizedCount: final.uncategorizedCount };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name) => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1]; };
  if (args.includes('--help')) {
    console.log('사용법: node scripts/assign-categories.mjs --tsv <경로> --base-url <주소> [--order "이름,이름"]\nPAGES_API_TOKEN 환경 변수가 필요합니다.');
    return;
  }
  const path = option('--tsv');
  const baseUrl = option('--base-url');
  const token = process.env.PAGES_API_TOKEN;
  if (!path || !baseUrl || !token) throw new Error('--tsv, --base-url과 PAGES_API_TOKEN이 필요합니다. --help를 확인하세요.');
  const result = await assignCategories({ tsv: await readFile(path, 'utf8'), baseUrl, token, order: (option('--order') || '').split(',').map((name) => name.trim()).filter(Boolean) });
  console.log(JSON.stringify(result, null, 2));
  if (result.failed.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
