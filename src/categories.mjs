function json(data, status = 200) {
  return Response.json(data, { status });
}

export async function listCategories(env) {
  const { results } = await env.PAGES_DB.prepare(`
    SELECT c.category_id AS id, c.name, COUNT(d.doc_id) AS documentCount
    FROM categories c LEFT JOIN documents d ON d.category_id = c.category_id AND d.slug IS NOT NULL
    GROUP BY c.category_id, c.name, c.created_at ORDER BY c.created_at, c.category_id
  `).all();
  const counts = await env.PAGES_DB.prepare(`
    SELECT COUNT(*) AS totalCount, COUNT(CASE WHEN category_id IS NULL THEN 1 END) AS uncategorizedCount
    FROM documents WHERE slug IS NOT NULL
  `).first();
  return { categories: results, uncategorizedCount: counts.uncategorizedCount, totalCount: counts.totalCount };
}

export async function categoryByName(env, name) {
  const { results } = await env.PAGES_DB.prepare('SELECT category_id AS id, name FROM categories').all();
  return results.find((category) => category.name.toLocaleLowerCase() === name.toLocaleLowerCase()) || null;
}

export async function handleCategories(request, env, id) {
  if (request.method === 'GET' && !id) return json(await listCategories(env));
  if (request.method === 'POST' && !id || request.method === 'PATCH' && id) {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'JSON이 필요합니다.' }, 400); }
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name || [...name].length > 40 || name === '전체' || name === '미분류') return json({ error: '이름은 1~40자이며 전체와 미분류는 사용할 수 없습니다.' }, 400);
    if (id && !await env.PAGES_DB.prepare('SELECT category_id FROM categories WHERE category_id = ?').bind(id).first()) return json({ error: '카테고리를 찾을 수 없습니다.' }, 404);
    const duplicate = await categoryByName(env, name);
    if (duplicate && duplicate.id !== id) return json({ error: '이미 있는 카테고리 이름입니다.' }, 409);
    const categoryId = id || crypto.randomUUID();
    try {
      if (id) await env.PAGES_DB.prepare('UPDATE categories SET name = ? WHERE category_id = ?').bind(name, id).run();
      else {
        const now = new Date().toISOString();
        await env.PAGES_DB.prepare("INSERT INTO categories (category_id, name, created_at) SELECT ?, ?, CASE WHEN MAX(created_at) >= ? THEN strftime('%Y-%m-%dT%H:%M:%fZ', MAX(created_at), '+0.001 seconds') ELSE ? END FROM categories").bind(categoryId, name, now, now).run();
      }
    } catch (error) {
      if (/unique/i.test(error.message)) return json({ error: '이미 있는 카테고리 이름입니다.' }, 409);
      throw error;
    }
    return json({ category: { id: categoryId, name } }, id ? 200 : 201);
  }
  if (request.method === 'DELETE' && id) {
    const existing = await env.PAGES_DB.prepare('SELECT category_id FROM categories WHERE category_id = ?').bind(id).first();
    if (!existing) return json({ error: '카테고리를 찾을 수 없습니다.' }, 404);
    const results = await env.PAGES_DB.batch([
      env.PAGES_DB.prepare('UPDATE documents SET category_id = NULL WHERE category_id = ?').bind(id),
      env.PAGES_DB.prepare('DELETE FROM categories WHERE category_id = ?').bind(id),
    ]);
    return json({ movedCount: results[0].meta.changes });
  }
  return json({ error: 'Not found' }, 404);
}

export async function assignDocumentCategory(request, env, slug) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'JSON이 필요합니다.' }, 400); }
  if (!body || !Object.hasOwn(body, 'categoryId') || body.categoryId !== null && typeof body.categoryId !== 'string') return json({ error: 'categoryId가 필요합니다.' }, 400);
  const document = await env.PAGES_DB.prepare('SELECT category_id FROM documents WHERE slug = ?').bind(slug).first();
  if (!document) return json({ error: '문서를 찾을 수 없습니다.' }, 404);
  const category = body.categoryId === null ? null : await env.PAGES_DB.prepare('SELECT category_id AS id, name FROM categories WHERE category_id = ?').bind(body.categoryId).first();
  if (body.categoryId !== null && !category) return json({ error: '카테고리를 찾을 수 없습니다.' }, 400);
  const changed = document.category_id !== body.categoryId;
  if (changed) await env.PAGES_DB.prepare('UPDATE documents SET category_id = ? WHERE slug = ?').bind(body.categoryId, slug).run();
  return json({ slug, category, changed });
}
