// Accessed only after adminSession(). Amounts are integer euro cents.
export async function savePackage(req, db, id, reply) {
  const fail = (error, status = 400) => reply(req, { error }, status);
  if (
    !req.headers.get('content-type')?.startsWith('application/json') ||
    Number(req.headers.get('content-length')) > 16384
  )
    return fail('Provjerite format paketa.');
  const data = await req.json().catch(() => null);
  if (!data) return fail('Nedostaju podaci.');
  const { plan, priceCents, paid, gb, days, extraDays, note, revision, eventId } = data;
  if (
    !['basic', 'standard', 'premium', 'custom'].includes(plan) ||
    !(
      priceCents === null ||
      (Number.isSafeInteger(priceCents) && priceCents >= 0 && priceCents <= 99999999)
    ) ||
    typeof paid !== 'boolean' ||
    (paid && priceCents === null) ||
    ![5, 10, 20].includes(gb) ||
    !([30, 60, 90].includes(days) || (days === 0 && eventId && extraDays === 0)) ||
    !Number.isInteger(extraDays) ||
    extraDays < 0 ||
    extraDays > 3650 ||
    (!eventId && extraDays !== 0) ||
    typeof note !== 'string' ||
    note.length > 1000 ||
    typeof revision !== 'string' ||
    !(eventId === null || (Number.isSafeInteger(eventId) && eventId > 0))
  )
    return fail('Provjerite cijenu, prostor, trajanje i napomenu.');
  const rev = crypto.randomUUID();
  const bytes = gb * 1024 ** 3;
  // A fresh revision gates both writes in one D1 transaction. Reject stale forms
  // and quota reductions below already stored or reserved media.
  const [saved] = await db.batch([
    db
      .prepare(
        `UPDATE organizers SET plan_name=?,price_cents=?,
    paid_at=CASE WHEN ?=1 THEN COALESCE(paid_at,unixepoch()) ELSE NULL END,
    package_gb=?,package_days=?,admin_note=?,package_revision=?
    WHERE id=? AND package_revision=? AND (?>0 OR EXISTS(SELECT 1 FROM events WHERE owner_id=organizers.id AND COALESCE(plan_days,retention_days)=0)) AND
    (SELECT id FROM events WHERE owner_id=organizers.id) IS ? AND
    NOT EXISTS(SELECT 1 FROM photos WHERE event_id=? AND file_size IS NULL AND
      ? < (SELECT storage_limit_bytes FROM events WHERE id=?)) AND
    COALESCE((SELECT SUM(file_size) FROM photos WHERE event_id=?),0)<=?`
      )
      .bind(
        plan,
        priceCents,
        Number(paid),
        gb,
        days || 30,
        note.trim(),
        rev,
        id,
        revision,
        days,
        eventId,
        eventId,
        bytes,
        eventId,
        eventId,
        bytes
      ),
    db
      .prepare(
        `UPDATE events SET storage_limit_bytes=?,plan_days=?,extra_days=?,updated_at=datetime('now')
     WHERE id=? AND owner_id=? AND EXISTS(SELECT 1 FROM organizers WHERE id=? AND package_revision=?)`
      )
      .bind(bytes, days, extraDays, eventId, id, id, rev),
    db
      .prepare(
        `DELETE FROM organizer_requests WHERE organizer_id=? AND kind='extension' AND event_id=?
      AND min_total_days<=? AND EXISTS (SELECT 1 FROM organizers WHERE id=? AND package_revision=?)`
      )
      .bind(id, eventId, days + extraDays, id, rev),
  ]);
  if (!saved.meta.changes)
    return fail('Podaci su promijenjeni ili je prostor manji od zauzeća. Osvježite popis.', 409);
  return reply(req, { ok: true });
}
