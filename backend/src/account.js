import { AVAILABLE, DAYS, mediaKind } from './upload.js';
import { verifyGoogleToken } from './google-auth.js';
import { digest as hash } from './permissions.js';
import { readArchive } from './archive.js';
const secret = () => crypto.randomUUID() + crypto.randomUUID();
async function allowed(db, key, seconds, max) {
  const row = await db
    .prepare(
      `INSERT INTO login_limits VALUES (?,1,unixepoch()+?)
 ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<? RETURNING hits`
    )
    .bind(key, seconds, max)
    .first();
  return !!row;
}
export async function account(req, env, path, reply, handlers) {
  const db = env.online_uspomene_db;
  const post = req.method === 'POST';
  const fail = (error, status = 400) => reply(req, { error }, status);
  const reject = () => fail('Prijava je istekla. Prijavite se ponovno.', 401);
  const invalid = () => fail('Kod nije ispravan ili je istekao.');
  if (post && !req.headers.get('Content-Type')?.toLowerCase().startsWith('application/json'))
    return fail('Očekuje se JSON.', 415);
  const eventWrite = /^\/account\/events(?:\/\d+)?$/.test(path);
  if (post && Number(req.headers.get('content-length')) > (eventWrite ? 2162688 : 32768))
    return fail('Prevelik zahtjev.', 413);
  if (
    post &&
    (path === '/account/google' ||
      path === '/account/admin-google' ||
      path === '/account/admin-nonce')
  ) {
    const admin = path !== '/account/google';
    if (!env.GOOGLE_CLIENT_ID || (path === '/account/admin-google' && !env.ADMIN_GOOGLE_SUB))
      return fail('Prijava nije konfigurirana.', 503);
    const ip = await hash(req.headers.get('CF-Connecting-IP') || 'local');
    await db.batch(
      ['login_limits', 'admin_sessions', 'organizer_sessions'].map((t) =>
        db.prepare('DELETE FROM ' + t + ' WHERE expires<=unixepoch()')
      )
    );
    if (!(await allowed(db, path + ip, 60, 20))) return fail('Previše pokušaja prijave.', 429);
    if (path === '/account/admin-nonce') {
      const nonce = secret();
      await db
        .prepare('INSERT INTO login_limits VALUES (?,1,unixepoch()+600)')
        .bind('nonce:' + (await hash(nonce)))
        .run();
      return reply(req, { nonce });
    }
    const body = await req.json().catch(() => null);
    if (typeof body?.credential !== 'string' || !body.credential || body.credential.length > 16384)
      return fail('Nedostaje Google potvrda.');
    let google;
    try {
      google = await verifyGoogleToken(body.credential, env);
    } catch {
      return fail('Neispravna Google potvrda.', 401);
    }
    const token = secret();
    if (admin || (body.dashboard === true && google.googleId === env.ADMIN_GOOGLE_SUB)) {
      if (google.googleId !== env.ADMIN_GOOGLE_SUB || typeof google.nonce !== 'string')
        return fail('Nemate administratorske ovlasti.', 403);
      const used = await db
        .prepare('DELETE FROM login_limits WHERE bucket=? AND expires>unixepoch()')
        .bind('nonce:' + (await hash(google.nonce)))
        .run();
      if (!used.meta.changes) return fail('Ponovite Google prijavu.', 401);
      await db
        .prepare('INSERT INTO admin_sessions VALUES (?,?,unixepoch()+3600)')
        .bind(await hash(token), google.googleId)
        .run();
      return reply(req, { token, role: 'admin' });
    }
    // Only a verified Gmail address may claim a matching unlinked organizer.
    // The verified subject remains the sole key for issuing a session.
    const [, , created] = await db.batch([
      db
        .prepare(
          `UPDATE organizers SET google_sub=?
           WHERE email=? AND google_sub IS NULL AND ?=1
           AND NOT EXISTS (SELECT 1 FROM organizers WHERE google_sub=?)`
        )
        .bind(
          google.googleId,
          google.email,
          google.email.endsWith('@gmail.com') ? 1 : 0,
          google.googleId
        ),
      db
        .prepare('INSERT INTO organizers(email,google_sub) VALUES (?,?) ON CONFLICT DO NOTHING')
        .bind(google.email, google.googleId),
      db
        .prepare(
          'INSERT INTO organizer_sessions SELECT ?,id,unixepoch()+43200 FROM organizers WHERE google_sub=?'
        )
        .bind(await hash(token), google.googleId),
    ]);
    if (!created.meta.changes) return fail('Račun već postoji. Prijavite se e-mail kodom.', 409);
    return reply(req, { token });
  }
  if (post && path === '/account/code') {
    const body = await req.json().catch(() => null);
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email))
      return fail('Provjerite e-mail adresu.');
    const unavailable = () => fail('Slanje koda nije dostupno. Pokušajte kasnije.', 503);
    if (!env.RESEND_API_KEY || !env.AUTH_FROM) return unavailable();
    const limit = () => fail('Previše zahtjeva. Pričekajte prije novog pokušaja.', 429);
    const ip = await hash(req.headers.get('CF-Connecting-IP') || 'local');
    const mail = await hash(email);
    await db.batch(
      ['login_limits', 'login_codes', 'organizer_sessions'].map((table) =>
        db.prepare('DELETE FROM ' + table + ' WHERE expires<=unixepoch()')
      )
    );
    if (
      !(await allowed(db, 'ip:' + ip, 3600, 20)) ||
      !(await allowed(db, 'wait:' + mail, 60, 1)) ||
      !(await allowed(db, 'hour:' + mail, 3600, 5)) ||
      !(await allowed(db, 'all', 3600, 100))
    )
      return limit();
    const challenge = secret();
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
    const id = await hash(challenge);
    await db
      .prepare('INSERT INTO login_codes(id,email,digest,expires) VALUES (?,?,?,unixepoch()+600)')
      .bind(id, email, await hash(challenge + code))
      .run();
    const sent = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.AUTH_FROM,
        to: [email],
        subject: 'ReMoment · Vaš kod za prijavu',
        text:
          'Vaš kod za ReMoment je ' +
          code +
          '. Vrijedi 10 minuta. Nemojte ga dijeliti. Ako niste tražili kod, zanemarite ovu poruku.',
      }),
    }).catch(() => null);
    if (!sent?.ok) {
      await db.prepare('DELETE FROM login_codes WHERE id=?').bind(id).run();
      return unavailable();
    }
    return reply(req, { challenge });
  }
  if (post && path === '/account/verify') {
    const body = await req.json().catch(() => null);
    const { challenge, code } = body || {};
    if (
      typeof challenge !== 'string' ||
      challenge.length !== 72 ||
      typeof code !== 'string' ||
      !/^\d{6}$/.test(code)
    )
      return invalid();
    const id = await hash(challenge);
    const digest = await hash(challenge + code);
    // Serialize guesses and consume a matching challenge in the same D1 transaction.
    const [, used] = await db.batch([
      db
        .prepare(
          'UPDATE login_codes SET attempts=attempts+1 WHERE id=? AND attempts<5 AND digest<>?'
        )
        .bind(id, digest),
      db
        .prepare(
          'DELETE FROM login_codes WHERE id=? AND digest=? AND attempts<5 AND expires>unixepoch() RETURNING email'
        )
        .bind(id, digest),
    ]);
    const email = used.results[0]?.email;
    if (!email) return invalid();
    const token = secret();
    await db.batch([
      db
        .prepare('INSERT INTO organizers(email) VALUES (?) ON CONFLICT(email) DO NOTHING')
        .bind(email),
      db
        .prepare(
          'INSERT INTO organizer_sessions SELECT ?,id,unixepoch()+43200 FROM organizers WHERE email=?'
        )
        .bind(await hash(token), email),
    ]);
    return reply(req, { token });
  }
  const token = req.headers.get('Authorization')?.match(/^Bearer ([0-9a-f-]{72})$/)?.[1];
  if (!token) return reject();
  const key = await hash(token);
  if (post && path === '/account/logout') {
    await db.prepare('DELETE FROM organizer_sessions WHERE digest=?').bind(key).run();
    return reply(req, { ok: true });
  }
  const user = await db
    .prepare(
      "SELECT o.id,o.email,o.package_gb,o.package_days,EXISTS(SELECT 1 FROM event_permissions WHERE organizer_id=o.id AND state='approved') AS approved FROM organizer_sessions s JOIN organizers o ON s.organizer_id=o.id WHERE s.digest=? AND s.expires>unixepoch()"
    )
    .bind(key)
    .first();
  if (!user) return reject();
  const gallery = path.match(/^\/account\/events\/(\d+)\/gallery$/);
  if (gallery && (req.method === 'GET' || post)) {
    const event = await db
      .prepare(`SELECT id FROM events WHERE id=? AND owner_id=? AND (${AVAILABLE})`)
      .bind(Number(gallery[1]), user.id)
      .first();
    if (!event) return fail('Događaj nije dostupan.', 404);
    const scope = "event_id=? AND upload_state='ready'";
    if (!post) {
      const params = new URL(req.url).searchParams;
      const before = Number(params.get('before') || Number.MAX_SAFE_INTEGER);
      const kind = params.get('kind') || 'all';
      if (
        !Number.isSafeInteger(before) ||
        before < 1 ||
        !['all', 'photo', 'video', 'audio'].includes(kind)
      )
        return fail('Neispravan filter.');
      const filter =
        kind === 'all'
          ? ''
          : kind === 'photo'
            ? " AND content_type LIKE 'image/%'"
            : " AND content_type LIKE '" + kind + "/%'";
      const rows = await db
        .prepare(
          'SELECT id,r2_key,original_name,content_type,file_size,guest_name,message,status,created_at FROM photos WHERE ' +
            scope +
            filter +
            ' AND id<? ORDER BY id DESC LIMIT 25'
        )
        .bind(event.id, before)
        .all();
      const items = rows.results.slice(0, 24).map((p) => ({
        id: p.id,
        url: `${env.BUCKET_PUBLIC_URL}/${p.r2_key}`,
        originalName: p.original_name,
        mime: p.content_type,
        bytes: p.file_size,
        kind: mediaKind(p.content_type),
        guest: p.guest_name,
        message: p.message,
        hidden: p.status === 'rejected',
        uploaded: p.created_at,
      }));
      return reply(req, {
        items,
        next: rows.results.length > 24 ? items.at(-1).id : null,
      });
    }
    const body = await req.json().catch(() => null);
    const { action, ids } = body || {};
    if (
      !['hide', 'show', 'delete'].includes(action) ||
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 80 ||
      ids.some((id) => !Number.isSafeInteger(id) || id < 1) ||
      new Set(ids).size !== ids.length
    )
      return fail('Odaberite do 80 uspomena.');
    const where = scope + ' AND id IN (' + ids.map(() => '?').join(',') + ')';
    const rows = await db
      .prepare('SELECT id,r2_key FROM photos WHERE ' + where)
      .bind(event.id, ...ids)
      .all();
    if (rows.results.length !== ids.length) return fail('Uspomena nije dostupna.', 404);
    if (action === 'delete') {
      await env.PHOTOS.delete(rows.results.map((p) => p.r2_key));
      await db
        .prepare('DELETE FROM photos WHERE ' + where)
        .bind(event.id, ...ids)
        .run();
    } else {
      await db
        .prepare('UPDATE photos SET status=? WHERE ' + where)
        .bind(action === 'hide' ? 'rejected' : 'approved', event.id, ...ids)
        .run();
    }
    return reply(req, { ok: true });
  }
  const archive = path.match(/^\/account\/events\/(\d+)\/archive(?:\/(\d+))?$/);
  if (req.method === 'GET' && archive) {
    const event = await db
      .prepare(`SELECT id FROM events WHERE id=? AND owner_id=? AND (${AVAILABLE})`)
      .bind(Number(archive[1]), user.id)
      .first();
    if (!event) return fail('Događaj nije dostupan.', 404);
    return readArchive(
      req,
      env,
      event.id,
      archive[2],
      reply,
      handlers.getCorsHeaders,
      new URL(req.url).searchParams.get('includeHidden') === '1'
    );
  }
  if (post && path === '/account/requests/setup') {
    const body = await req.json().catch(() => null);
    if (!user.approved) return fail('Najprije je potrebno odobrenje administratora.', 403);
    if (body?.cancel === true) {
      await db
        .prepare("DELETE FROM organizer_requests WHERE organizer_id=? AND kind='setup'")
        .bind(user.id)
        .run();
      return reply(req, { ok: true });
    }
    const result = await db
      .prepare(
        `INSERT INTO organizer_requests(organizer_id,kind)
      SELECT ?, 'setup' WHERE EXISTS (SELECT 1 FROM event_permissions WHERE organizer_id=? AND state='approved')
      AND NOT EXISTS (SELECT 1 FROM events WHERE owner_id=?)
      ON CONFLICT(organizer_id,kind) DO NOTHING`
      )
      .bind(user.id, user.id, user.id)
      .run();
    if (!result.meta.changes) {
      const existing = await db
        .prepare("SELECT 1 FROM organizer_requests WHERE organizer_id=? AND kind='setup'")
        .bind(user.id)
        .first();
      if (!existing) return fail('Kreiranje događaja više nije dostupno.', 409);
    }
    return reply(req, { ok: true });
  }
  if (post && path === '/account/requests/extension') {
    const body = await req.json().catch(() => null);
    if (![30, 60, 90].includes(body?.days)) return fail('Odaberite 30, 60 ili 90 dodatnih dana.');
    const saved = await db
      .prepare(
        `INSERT INTO organizer_requests(organizer_id,kind,event_id,days,min_total_days)
      SELECT ?, 'extension', id, ?, ${DAYS}+? FROM events WHERE owner_id=? AND ${DAYS}>0
      ON CONFLICT(organizer_id,kind) DO UPDATE SET event_id=excluded.event_id,days=excluded.days,
        min_total_days=excluded.min_total_days,created_at=unixepoch()`
      )
      .bind(user.id, body.days, body.days, user.id)
      .run();
    return saved.meta.changes
      ? reply(req, { ok: true })
      : fail('Događaj nema rok za produljenje.', 409);
  }

  if (req.method === 'GET' && path === '/account/me') {
    const row = await db
      .prepare(
        `SELECT e.*, (${AVAILABLE}) AS available,
 CASE WHEN ${DAYS}>0 THEN strftime('%Y-%m-%dT%H:%M:%SZ',COALESCE(event_date,created_at),'+'||${DAYS}||' days') END AS expires_at,
 (SELECT COALESCE(SUM(file_size),0) FROM photos WHERE event_id=e.id) used_bytes,
 EXISTS(SELECT 1 FROM photos WHERE event_id=e.id AND (file_size IS NULL OR file_size<=0)) unknown_size,
 (SELECT count(*) FROM photos WHERE event_id=e.id AND upload_state='ready' AND status!='rejected') total_photos,
 (SELECT count(*) FROM photos WHERE event_id=e.id AND upload_state='ready') total_media,
  (SELECT count(*) FROM guests WHERE event_id=e.id) guest_count FROM events e WHERE owner_id=?`
      )
      .bind(user.id)
      .first();
    const requests = await db
      .prepare('SELECT kind,days FROM organizer_requests WHERE organizer_id=?')
      .bind(user.id)
      .all();
    return reply(req, {
      helpRequested: !row && !!user.approved && requests.results.some((r) => r.kind === 'setup'),
      extensionDays: row ? requests.results.find((r) => r.kind === 'extension')?.days || 0 : 0,
      email: user.email,
      packageGb: user.package_gb,
      packageDays: user.package_days,
      canCreate: !row && !!user.approved,
      event: row
        ? {
            ...handlers.mapEventRow(row),
            available: !!row.available,
            expiresAt: row.expires_at,
            usedBytes: row.used_bytes,
            totalMedia: row.total_media,
            unknownSize: !!row.unknown_size,
          }
        : null,
    });
  }
  if (post && path === '/account/events') {
    if (!user.approved) {
      const exists = await db
        .prepare('SELECT id FROM events WHERE owner_id=?')
        .bind(user.id)
        .first();
      return exists
        ? fail('Već imate događaj.', 409)
        : fail('Za kreiranje događaja potrebno je odobrenje administratora.', 403);
    }
    return handlers.adminCreateEvent(req, env, user.id);
  }
  const edit = path.match(/^\/account\/events\/(\d+)$/);
  if (post && edit) return handlers.adminUpdateEvent(req, env, Number(edit[1]), user.id);
  return fail('Nepoznata ruta.', 404);
}
