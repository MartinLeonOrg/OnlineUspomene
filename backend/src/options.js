import { AVAILABLE, isAvailable } from './upload.js';

const defaults = {
  photos: true,
  video: true,
  gallery: true,
  camera: true,
  continuous: true,
  burst: false,
  gestures: false,
  booth: false,
  hearts: false,
  filter: false,
  refresh: false,
  zip: false,
  slideshow: false,
  book: false,
  tasks: false,
};
export function options(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const result = { ...defaults };
  for (const key of Object.keys(defaults)) {
    if (body[key] !== undefined && typeof body[key] !== 'boolean') return null;
    result[key] = body[key] ?? defaults[key];
  }
  if (!result.photos && !result.video && !result.gallery && !result.book) return null;
  for (const [key, max] of Object.entries({ welcome: 320, cover: 1024, color: 7, font: 16 })) {
    const value = body[key] ?? '';
    if (typeof value !== 'string' || value.length > max) return null;
    result[key] = value.trim();
  }
  if (result.cover && !/^https:\/\//i.test(result.cover)) return null;
  if (result.cover) {
    try {
      const u = new URL(result.cover);
      if (u.username || u.password || !u.hostname) return null;
    } catch {
      return null;
    }
  }
  if (result.color && !/^#[a-f0-9]{6}$/i.test(result.color)) return null;
  if (!['', 'classic', 'modern', 'romantic'].includes(result.font)) return null;
  const list = body.challenges ?? [];
  if (
    !Array.isArray(list) ||
    list.length > 15 ||
    list.some((t) => typeof t !== 'string' || !t.trim() || t.length > 120)
  )
    return null;
  result.challenges = [...new Set(list.map((t) => t.trim()))];
  if (result.tasks && result.photos && !result.challenges.length) return null;
  return result;
}

export async function interaction(request, env, slug, action, id, json, cors) {
  const db = env.online_uspomene_db;
  const event = await db
    .prepare(
      `SELECT id,is_active,options_json,(${AVAILABLE}) AS available FROM events WHERE slug=?`
    )
    .bind(slug)
    .first();
  const fail = (error, status = 403) => json(request, { error }, status);
  if (!event || !isAvailable(event)) return fail('Događaj nije dostupan.');
  const o = options(JSON.parse(event.options_json));
  if (action === 'book') {
    if (!o.book || id) return fail('Knjiga dojmova nije dostupna.');
    if (request.method === 'GET') {
      const rows = await db
        .prepare(
          'SELECT id,guest,message,created_at FROM event_notes WHERE event_id=? ORDER BY id DESC LIMIT 300'
        )
        .bind(event.id)
        .all();
      return json(request, rows.results);
    }
  } else {
    if (!o.gallery || !id || !(action === 'heart' ? o.hearts : o.zip))
      return fail('Opcija nije dostupna.');
    const photo = await db
      .prepare(
        "SELECT id,r2_key,content_type FROM photos WHERE event_id=? AND id=? AND status!='rejected' AND upload_state='ready' AND content_type LIKE 'image/%'"
      )
      .bind(event.id, id)
      .first();
    if (!photo) return fail('Fotografija nije dostupna.', 404);
    if (action === 'original' && request.method === 'GET') {
      const object = await env.PHOTOS.get(photo.r2_key);
      if (!object) return fail('Fotografija nije dostupna.', 404);
      return new Response(object.body, {
        headers: {
          ...cors(request),
          'Cache-Control': 'no-store',
          'Content-Type': 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
  }
  if (request.method !== 'POST' || action === 'original') return fail('Metoda nije podržana.', 405);
  if (Number(request.headers.get('Content-Length') || Infinity) > 4096)
    return fail('Prevelik zahtjev.', 413);
  const data = await request.json().catch(() => null);
  if (typeof data?.visitor !== 'string' || !/^[a-f0-9-]{36}$/i.test(data.visitor))
    return fail('Neispravan posjetitelj.', 400);
  if (action === 'heart') {
    if (typeof data.liked !== 'boolean') return fail('Neispravna reakcija.', 400);
    await db
      .prepare(
        data.liked
          ? 'INSERT OR IGNORE INTO photo_hearts(photo_id,visitor) VALUES (?,?)'
          : 'DELETE FROM photo_hearts WHERE photo_id=? AND visitor=?'
      )
      .bind(id, data.visitor)
      .run();
    return json(
      request,
      await db
        .prepare('SELECT COUNT(*) AS hearts FROM photo_hearts WHERE photo_id=?')
        .bind(id)
        .first()
    );
  }
  if (
    typeof data.guest !== 'string' ||
    !data.guest.trim() ||
    data.guest.length > 80 ||
    typeof data.message !== 'string' ||
    !data.message.trim() ||
    data.message.length > 500
  )
    return fail('Unesite potpis i poruku do 500 znakova.', 400);
  await db
    .prepare(
      "INSERT INTO event_notes(event_id,visitor,guest,message) VALUES (?,?,?,?) ON CONFLICT(event_id,visitor) DO UPDATE SET guest=excluded.guest,message=excluded.message,created_at=datetime('now')"
    )
    .bind(event.id, data.visitor, data.guest.trim(), data.message.trim())
    .run();
  return json(request, { ok: true });
}
