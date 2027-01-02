import { savePackage } from './packages.js';
export async function digest(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('');
}
export async function adminSession(req, env) {
  const token = req.headers.get('Authorization')?.match(/^Bearer ([0-9a-f-]{72})$/)?.[1];
  if (!token || !env.ADMIN_GOOGLE_SUB) return null;
  return env.online_uspomene_db
    .prepare(
      'SELECT digest,subject FROM admin_sessions WHERE digest=? AND subject=? AND expires>unixepoch()'
    )
    .bind(await digest(token), env.ADMIN_GOOGLE_SUB)
    .first();
}
export async function permissions(req, db, path, admin, reply) {
  if (path === '/admin/logout' && req.method === 'POST') {
    await db.prepare('DELETE FROM admin_sessions WHERE digest=?').bind(admin.digest).run();
    return reply(req, { ok: true });
  }
  if (path === '/admin/organizers' && req.method === 'GET') {
    const rows = await db
      .prepare(
        `SELECT o.id,o.email,e.name AS eventName,e.id AS eventId,o.plan_name AS plan,
 EXISTS(SELECT 1 FROM organizer_requests r WHERE r.organizer_id=o.id AND r.kind='setup') AS helpRequested,
 COALESCE((SELECT days FROM organizer_requests r WHERE r.organizer_id=o.id AND r.kind='extension' AND r.event_id=e.id),0) AS extensionDays,
 o.price_cents AS priceCents,o.paid_at AS paidAt,o.admin_note AS note,o.package_revision AS revision,
 COALESCE(e.storage_limit_bytes/1073741824.0,o.package_gb) AS gb,
 COALESCE(e.plan_days,e.retention_days,o.package_days) AS days,COALESCE(e.extra_days,0) AS extraDays,
 COALESCE((SELECT SUM(file_size) FROM photos WHERE event_id=e.id),0) AS usedBytes,
 CASE WHEN COALESCE(e.plan_days,e.retention_days)+COALESCE(e.extra_days,0)>0 THEN
 strftime('%Y-%m-%dT%H:%M:%SZ',COALESCE(e.event_date,e.created_at),'+'||(COALESCE(e.plan_days,e.retention_days)+e.extra_days)||' days') END AS expiresAt,
 CASE WHEN e.id IS NOT NULL THEN 'active'
 WHEN p.state='approved' THEN 'approved' ELSE 'waiting' END AS state
 FROM organizers o LEFT JOIN event_permissions p ON o.id=p.organizer_id LEFT JOIN events e ON e.owner_id=o.id
 ORDER BY o.id DESC`
      )
      .all();
    return reply(req, rows.results);
  }
  const dismiss = path.match(/^\/admin\/organizers\/(\d+)\/requests\/(setup|extension)\/dismiss$/);
  if (dismiss && req.method === 'POST') {
    await db
      .prepare('DELETE FROM organizer_requests WHERE organizer_id=? AND kind=?')
      .bind(Number(dismiss[1]), dismiss[2])
      .run();
    return reply(req, { ok: true });
  }
  const pack = path.match(/^\/admin\/organizers\/(\d+)\/package$/);
  if (pack && req.method === 'POST') return savePackage(req, db, Number(pack[1]), reply);
  const edit = path.match(/^\/admin\/organizers\/(\d+)\/(approve|revoke)$/);
  if (!edit || req.method !== 'POST') return null;
  const state = edit[2] === 'approve' ? 'approved' : 'revoked';
  const result = await db
    .prepare(
      `INSERT INTO event_permissions(organizer_id,state,changed_by)
 SELECT id,?,? FROM organizers WHERE id=? AND NOT EXISTS(SELECT 1 FROM events WHERE owner_id=organizers.id)
 ON CONFLICT(organizer_id) DO UPDATE SET state=excluded.state,changed_by=excluded.changed_by,changed_at=unixepoch()`
    )
    .bind(state, admin.subject, Number(edit[1]))
    .run();
  if (result.meta.changes && state === 'revoked')
    await db
      .prepare("DELETE FROM organizer_requests WHERE organizer_id=? AND kind='setup'")
      .bind(Number(edit[1]))
      .run();
  return result.meta.changes
    ? reply(req, { ok: true })
    : reply(req, { error: 'Korisnik ne postoji ili već ima događaj.' }, 409);
}
