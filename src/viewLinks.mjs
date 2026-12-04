import { signToken } from './signedTokens.mjs';

const DAY_SECONDS = 86400;

async function serialize(row, env) {
  const status = row.revoked_at ? 'revoked' : Date.parse(row.expires_at) < Date.now() ? 'expired' : 'active';
  const token = status === 'revoked' ? null : await signToken({ typ: 'pages.view', rev: row.rev_id, exp: Math.floor(Date.parse(row.expires_at) / 1000), lid: row.link_id }, env.SESSION_SECRET);
  return {
    id: row.link_id,
    url: token ? `${String(env.BASE_URL || '').replace(/\/+$/, '')}/v/${token}/` : null,
    revId: row.rev_id,
    latest: row.rev_id === row.latest_revision,
    source: row.source,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    status,
  };
}

export async function createRecordedViewLink(env, revId, source, days) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const created = Math.floor(Date.now() / 1000);
  const createdAt = new Date(created * 1000).toISOString();
  const expiresAt = new Date((created + days * DAY_SECONDS) * 1000).toISOString();
  await env.PAGES_DB.prepare('INSERT INTO view_links (link_id, rev_id, source, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').bind(id, revId, source, createdAt, expiresAt).run();
  return serialize({ link_id: id, rev_id: revId, source, created_at: createdAt, expires_at: expiresAt, revoked_at: null, latest_revision: revId }, env);
}

export async function listViewLinks(env, docId) {
  const { results } = await env.PAGES_DB.prepare(`SELECT v.*, d.latest_revision FROM view_links v JOIN revisions r ON r.rev_id = v.rev_id JOIN documents d ON d.doc_id = r.doc_id WHERE d.doc_id = ? ORDER BY v.created_at DESC, v.rowid DESC LIMIT 50`).bind(docId).all();
  return Promise.all(results.map((row) => serialize(row, env)));
}

export async function viewLinkRecord(env, id) {
  return env.PAGES_DB.prepare('SELECT * FROM view_links WHERE link_id = ?').bind(id).first();
}

export async function revokeViewLink(env, id) {
  const row = await env.PAGES_DB.prepare(`SELECT v.*, d.latest_revision FROM view_links v JOIN revisions r ON r.rev_id = v.rev_id JOIN documents d ON d.doc_id = r.doc_id WHERE v.link_id = ?`).bind(id).first();
  if (!row) return null;
  if (!row.revoked_at) {
    row.revoked_at = new Date().toISOString();
    await env.PAGES_DB.prepare('UPDATE view_links SET revoked_at = ? WHERE link_id = ? AND revoked_at IS NULL').bind(row.revoked_at, id).run();
  }
  return serialize(row, env);
}
