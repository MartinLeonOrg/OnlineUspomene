// Called only after admin authorization or a verified owner/event check.
export async function readArchive(req, env, eventId, photoId, reply, cors, includeHidden) {
  if (
    !Number.isSafeInteger(eventId) ||
    eventId < 1 ||
    (photoId && (!Number.isSafeInteger(Number(photoId)) || Number(photoId) < 1))
  )
    return reply(req, { error: 'Neispravna oznaka.' }, 400);
  const db = env.online_uspomene_db;
  const fail = (error, status = 400) => reply(req, { error }, status);
  const visible =
    "event_id=? AND upload_state='ready'" + (includeHidden ? '' : " AND status!='rejected'");
  if (!photoId) {
    const cursor = Number(new URL(req.url).searchParams.get('after') || 0);
    if (!Number.isSafeInteger(cursor) || cursor < 0) return fail('Neispravan nastavak popisa.');
    const rows = await db
      .prepare(
        'SELECT id,content_type AS mime,file_size AS bytes FROM photos WHERE ' +
          visible +
          ' AND id>? ORDER BY id LIMIT 500'
      )
      .bind(eventId, cursor)
      .all();
    return reply(req, { items: rows.results });
  }
  const file = await db
    .prepare('SELECT r2_key FROM photos WHERE ' + visible + ' AND id=?')
    .bind(eventId, Number(photoId))
    .first();
  const obj = file && (await env.PHOTOS.get(file.r2_key));
  if (!obj) return fail('Datoteka nije dostupna.', 404);
  return new Response(obj.body, {
    headers: {
      ...cors(req),
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
