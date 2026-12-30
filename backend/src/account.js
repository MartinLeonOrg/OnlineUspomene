const hash = async (text) => {
  const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(data), (x) => x.toString(16).padStart(2, '0')).join('');
};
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
  if (post && Number(req.headers.get('content-length')) > 32768)
    return fail('Prevelik zahtjev.', 413);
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
      'SELECT o.id,o.email FROM organizer_sessions s JOIN organizers o ON s.organizer_id=o.id WHERE s.digest=? AND s.expires>unixepoch()'
    )
    .bind(key)
    .first();
  if (!user) return reject();
  if (req.method === 'GET' && path === '/account/me') {
    const row = await db
      .prepare(
        `SELECT e.*, (SELECT count(*) FROM photos WHERE event_id=e.id AND upload_state='ready') total_photos,
  (SELECT count(*) FROM guests WHERE event_id=e.id) guest_count FROM events e WHERE owner_id=?`
      )
      .bind(user.id)
      .first();
    return reply(req, { email: user.email, event: row ? handlers.mapEventRow(row) : null });
  }
  if (post && path === '/account/events') return handlers.adminCreateEvent(req, env, user.id);
  const edit = path.match(/^\/account\/events\/(\d+)$/);
  if (post && edit) return handlers.adminUpdateEvent(req, env, Number(edit[1]), user.id);
  return fail('Nepoznata ruta.', 404);
}
