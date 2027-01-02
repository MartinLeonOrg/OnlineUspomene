import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let mailCode;
import { build } from 'esbuild';
import { generateKeyPair, SignJWT, exportJWK } from 'jose';
const pair = await generateKeyPair('RS256');
const publicKey = {
  ...(await exportJWK(pair.publicKey)),
  kid: 'local',
  alg: 'RS256',
};
const sign = (sub, nonce, aud = 'test-client', email = sub + '@gmail.com', verified = true) =>
  new SignJWT({ nonce, email, email_verified: verified })
    .setProtectedHeader({ alg: 'RS256', kid: 'local' })
    .setSubject(sub)
    .setAudience(aud)
    .setIssuer('https://accounts.google.com')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(pair.privateKey);
const bundle = await build({
  entryPoints: [join(root, 'src/index.js')],
  bundle: true,
  format: 'esm',
  write: false,
  platform: 'browser',
});
let adminToken;
const mf = new Miniflare(
  convertV4MiniflareOptions({
    outboundService: async (request) => {
      if (request.url === 'https://www.googleapis.com/oauth2/v3/certs')
        return Response.json({ keys: [publicKey] });
      assert.equal(request.url, 'https://api.resend.com/emails');
      mailCode = (await request.json()).text.match(/[0-9]{6}/)[0];
      return new Response('{}');
    },
    modules: [
      {
        type: 'ESModule',
        path: join(root, 'src/index.js'),
        contents: bundle.outputFiles[0].text,
      },
    ],
    modulesRoot: root,
    compatibilityDate: '2026-08-25',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: { online_uspomene_db: 'test-db' },
    r2Buckets: { PHOTOS: 'test-bucket' },
    bindings: {
      AUTH_FROM: 'test@example.com',
      RESEND_API_KEY: 'fake',
      GOOGLE_CLIENT_ID: 'test-client',
      ADMIN_GOOGLE_SUB: 'admin',
      BUCKET_PUBLIC_URL: 'https://mock-r2.invalid',
    },
  })
);
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp1sAAAAASUVORK5CYII=',
  'base64'
);
const url = 'http://localhost:8787';
let n = 0;
try {
  const db = await mf.getD1Database('online_uspomene_db');
  const r2 = await mf.getR2Bucket('PHOTOS');
  for (const file of [
    process.env.FRESH_D1 ? 'migrations/0001_initial_schema.sql' : 'tests/live-schema-fixture.sql',
    'migrations/0002_upload_safety.sql',
    'migrations/0003_event_options.sql',
    'migrations/0004_organizers.sql',
    'migrations/0005_google_auth.sql',
    'migrations/0006_guests.sql',
    'migrations/0007_admin_approvals.sql',
    'migrations/0008_packages.sql',
    'migrations/0009_organizer_requests.sql',
  ]) {
    const sql = (await readFile(join(root, file), 'utf8')).replace(/^\s*--.*$/gm, '');
    for (const stmt of sql
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean))
      await db.prepare(stmt).run();
  }
  const call = async (path, body, token = '') => {
    const r = await mf.dispatchFetch(url + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  };

  const { nonce } = await call('/account/admin-nonce', {});
  const credential = await sign('admin', nonce);
  assert.equal(
    (
      await call('/account/admin-google', {
        credential: await sign('other', nonce),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await call('/account/admin-google', {
        credential: await sign('admin', nonce, 'wrong'),
      })
    ).status,
    401
  );
  const adminLogin = await call('/account/admin-google', { credential });
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.token;
  assert.equal((await call('/account/admin-google', { credential })).status, 401);
  assert.equal(
    (
      await mf.dispatchFetch(url + '/admin/dashboard', {
        headers: { 'X-Admin-Key': 'local-test-key' },
      })
    ).status,
    401
  );
  const regular = await call('/account/google', {
    credential: await sign('admin', 'regular'),
  });
  assert.equal(regular.status, 200);
  assert.equal((await call('/admin/organizers', undefined, regular.token)).status, 401);
  assert.equal((await call('/account/events', { name: 'No' }, regular.token)).status, 403);
  console.log('Admin identity, audience, session separation, replay and default deny OK');
  await db
    .prepare(
      process.env.FRESH_D1
        ? "INSERT INTO events(slug,name,upload_token) VALUES ('demo','Demo','a'),('quota','Quota','b'),('batch','Batch','c'),('closed','Closed','d'),('expired','Expired','e'),('unknown','Unknown','f')"
        : "INSERT INTO events(slug,name) VALUES ('demo','Demo'),('quota','Quota'),('batch','Batch'),('closed','Closed'),('expired','Expired'),('unknown','Unknown')"
    )
    .run();
  await db
    .prepare('UPDATE events SET storage_limit_bytes=? WHERE slug=?')
    .bind(png.length, 'quota')
    .run();
  await db.prepare("UPDATE events SET is_active=0 WHERE slug='closed'").run();
  await db
    .prepare("UPDATE events SET event_date='2020-01-01',retention_days=30 WHERE slug='expired'")
    .run();
  await db
    .prepare(
      "INSERT INTO photos(event_id,r2_key,content_type) SELECT id,'unknown/file','image/jpeg' FROM events WHERE slug='unknown'"
    )
    .run();
  const post = async (
    slug = 'demo',
    {
      id = randomUUID(),
      batch = randomUUID(),
      body = png,
      type = 'image/png',
      path = '/upload',
      challenge = '',
    } = {}
  ) => {
    const response = await mf.dispatchFetch(url + '/events/' + slug + path, {
      method: 'POST',
      headers: {
        'Content-Type': type,
        'Content-Length': String(body.length),
        'X-Upload-Id': id,
        'X-Challenge': encodeURIComponent(challenge),
        'X-Upload-Batch': batch,
        'X-File-Name': encodeURIComponent('test.png'),
        'X-Guest-Name': encodeURIComponent('Test gost'),
        'X-Photo-Message': encodeURIComponent('Čestitam!'),
      },
      body,
    });
    let data;
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    return { status: response.status, data, id };
  };
  const get = async (path, admin = false) => {
    const response = await mf.dispatchFetch(
      url + path,
      admin ? { headers: { Authorization: 'Bearer ' + adminToken } } : undefined
    );
    return { status: response.status, data: await response.json() };
  };
  const check = (name, fn) => {
    fn();
    console.log('PASS', ++n, name);
  };
  const first = await post();
  check('valid PNG upload', () => assert.equal(first.status, 201, JSON.stringify(first)));
  const obj = await r2.get(first.data.key);
  check('R2 bytes and metadata', () => {
    assert.equal(obj.size, png.length);
    assert.equal(obj.httpMetadata.contentType, 'image/png');
  });
  const gallery = await get('/events/demo/photos');
  check('D1 gallery item visible', () => {
    assert.equal(gallery.status, 200);
    assert.equal(gallery.data.length, 1);
    assert.equal(gallery.data[0].fileSize, png.length);
  });
  const retry = await post('demo', { id: first.id });
  check('idempotent retry', () => {
    assert.equal(retry.status, 200);
    assert.equal(retry.data.id, first.data.id);
  });
  const replayGallery = await get('/events/demo/photos');
  check('no duplicate row', () => assert.equal(replayGallery.data.length, 1));
  const svg = await post('demo', {
    type: 'image/svg+xml',
    body: Buffer.from('<svg></svg>'),
  });
  check('SVG blocked', () => assert.equal(svg.status, 415));
  const fake = await post('demo', {
    body: Buffer.from('not really a PNG at all'),
  });
  check('fake MIME blocked', () => assert.equal(fake.status, 415));
  // A local HTTP server may close the socket early without draining a rejected large body.
  let large;
  try {
    large = await post('demo', { body: Buffer.alloc(25 * 1024 * 1024 + 1) });
  } catch (error) {
    if (error.cause?.code !== 'ECONNRESET') throw error;
  }
  const afterLarge = await get('/events/demo/photos');
  check('25 MB server limit and no stored row', () => {
    if (large) assert.equal(large.status, 413);
    assert.equal(afterLarge.data.length, 1);
  });
  const quota = await Promise.all([post('quota'), post('quota')]);
  check('concurrent event quota', () =>
    assert.deepEqual(quota.map((x) => x.status).sort(), [201, 413])
  );
  const batch = randomUUID();
  const many = await Promise.all(Array.from({ length: 31 }, () => post('batch', { batch })));
  check('30 uploads per batch', () => {
    assert.equal(many.filter((x) => x.status === 201).length, 30);
    assert.equal(many.filter((x) => x.status === 413).length, 1);
  });
  const closed = await post('closed'),
    expired = await post('expired'),
    unknown = await post('unknown');
  check('inactive, expired and unknown-size records', () => {
    assert.equal(closed.status, 403);
    assert.equal(expired.status, 403);
    assert.equal(unknown.status, 409);
  });
  const expiredGallery = await get('/events/expired/photos'),
    closedGallery = await get('/events/closed/photos');
  check('expired/inactive gallery rejected', () => {
    assert.equal(expiredGallery.status, 403);
    assert.equal(closedGallery.status, 403);
  });
  const stale = await mf.dispatchFetch(url + '/events/demo/presign', {
    method: 'POST',
  });
  check('old presign blocked', () => assert.equal(stale.status, 410));
  const admin = await mf.dispatchFetch(url + '/admin/events', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + adminToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: 'New',
      eventDate: '2027-02-28',
      retentionDays: 90,
    }),
  });
  const event = await admin.json();
  check('admin event and retention', () => {
    assert.equal(admin.status, 201, JSON.stringify(event));
    assert.equal(event.retentionDays, 90);
    assert.equal(event.storageLimitBytes, 5368709120);
  });
  const adminList = await mf.dispatchFetch(url + '/admin/events', {
    headers: { Authorization: 'Bearer ' + adminToken },
  });
  check('admin list remains functional', () => assert.equal(adminList.status, 200));
  const mediaPath = '/media/upload';
  const video = await readFile(join(root, 'tests/fixtures/video.mp4'));
  const voice = await readFile(join(root, 'tests/fixtures/voice.webm'));
  const safariVoice = await readFile(join(root, 'tests/fixtures/voice.m4a'));
  const videoOptions = { path: mediaPath, type: 'video/mp4', body: video };
  const voiceOptions = { path: mediaPath, type: 'audio/webm', body: voice };
  const v = await post('demo', videoOptions);
  const a = await post('demo', voiceOptions);
  const safari = await post('demo', {
    path: mediaPath,
    type: 'audio/mp4',
    body: safariVoice,
  });
  check('video and both browser audio containers uploaded', () => {
    for (const result of [v, a, safari]) assert.equal(result.status, 201, JSON.stringify(result));
    assert.match(v.data.key, /\/videos\//);
    assert.match(a.data.key, /\/audio\//);
  });
  const videoObject = await r2.get(v.data.key);
  const audioObject = await r2.get(a.data.key);
  const videoBytes = Buffer.from(await videoObject.arrayBuffer());
  const audioBytes = Buffer.from(await audioObject.arrayBuffer());
  check('media bytes and metadata preserved in R2', () => {
    assert.equal(videoObject.httpMetadata.contentType, 'video/mp4');
    assert.equal(audioObject.httpMetadata.contentType, 'audio/webm');
    assert.deepEqual(videoBytes, video);
    assert.deepEqual(audioBytes, voice);
  });
  const all = await get('/events/demo/media');
  const legacy = await get('/events/demo/photos');
  check('mixed gallery and backward-compatible photo gallery', () => {
    assert.equal(all.status, 200);
    assert.deepEqual(all.data.map((item) => item.mediaType).sort(), [
      'audio',
      'audio',
      'photo',
      'video',
    ]);
    assert.equal(legacy.data.length, 1);
    assert.equal(legacy.data[0].mediaType, 'photo');
  });
  const fakeVideo = await post('demo', { ...videoOptions, body: png });
  const fakeVoice = await post('demo', {
    ...voiceOptions,
    body: Buffer.alloc(100),
  });
  const oldUpload = await post('demo', { ...videoOptions, path: '/upload' });
  check('mislabelled media and legacy video upload blocked', () => {
    assert.equal(fakeVideo.status, 415);
    assert.equal(fakeVoice.status, 415);
    assert.equal(oldUpload.status, 415);
  });
  const duplicateMedia = await post('demo', { ...videoOptions, id: v.id });
  check('media upload retry is idempotent', () => {
    assert.equal(duplicateMedia.status, 200);
    assert.equal(duplicateMedia.data.id, v.data.id);
  });
  const sharedQuota = await post('quota', voiceOptions);
  check('shared event quota includes photos and audio', () =>
    assert.equal(sharedQuota.status, 413)
  );
  const oversizedVoice = await post('demo', {
    ...voiceOptions,
    body: Buffer.alloc(10 * 1024 * 1024 + 1),
  }).catch((error) => {
    if (error.cause?.code !== 'ECONNRESET') throw error;
  });
  const oversizedVideo = await post('demo', {
    ...videoOptions,
    body: Buffer.alloc(90 * 1024 * 1024 + 1),
  }).catch((error) => {
    if (error.cause?.code !== 'ECONNRESET') throw error;
  });
  const afterOversized = await get('/events/demo/media');
  check('media size limits and no extra database rows', () => {
    if (oversizedVoice) assert.equal(oversizedVoice.status, 413);
    if (oversizedVideo) assert.equal(oversizedVideo.status, 413);
    assert.equal(afterOversized.data.length, 4);
  });
  const mediaAdmin = await get('/admin/photos?includeMedia=1', true);
  const oldAdmin = await get('/admin/photos', true);
  const dashboard = await get('/admin/dashboard?includeMedia=1', true);
  check('admin mixed gallery and dashboard', () => {
    assert.equal(mediaAdmin.status, 200);
    assert.equal(mediaAdmin.data.filter((item) => item.mediaType === 'audio').length, 2);
    assert.equal(
      oldAdmin.data.some((item) => item.mediaType !== 'photo'),
      false
    );
    assert.equal(dashboard.status, 200);
    assert.ok(
      dashboard.data.recentPhotos.some(
        (item) => item.mediaType === 'audio' || item.mediaType === 'video'
      )
    );
  });
  const reject = await mf.dispatchFetch(url + '/admin/photos/' + v.data.id + '/reject', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + adminToken },
  });
  const afterReject = await get('/events/demo/media');
  const deletion = await mf.dispatchFetch(url + '/admin/photos/' + a.data.id, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + adminToken },
  });
  const removed = await r2.get(a.data.key);
  check('media rejection hides in gallery; deletion removes R2', () => {
    assert.equal(reject.status, 200);
    assert.ok(!afterReject.data.some((item) => item.id === v.data.id));
    assert.equal(deletion.status, 200);
    assert.equal(removed, null);
  });
  const boundary = Buffer.alloc(90 * 1024 * 1024);
  video.copy(boundary);
  const accepted = await post('demo', { ...videoOptions, body: boundary });
  check('90 MiB video accepted at boundary', () => assert.equal(accepted.status, 201));
  const submit = async (path, data, auth = false) => {
    const body = JSON.stringify(data);
    const res = await mf.dispatchFetch(url + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(body)),
        ...(auth ? { Authorization: 'Bearer ' + adminToken } : {}),
      },
      body,
    });
    return { status: res.status, data: await res.json() };
  };
  const opts = {
    video: false,
    tasks: true,
    challenges: ['Prvi ples'],
    hearts: true,
    book: true,
    zip: true,
    booth: true,
  };
  const created = await submit('/admin/events', { name: 'Party', options: opts }, true);
  assert.equal(created.status, 201);
  const prefix = '/events/' + created.data.slug;
  const editPath = '/admin/events/' + created.data.id;
  const config = await get(prefix);
  check('options stored and published', () => {
    assert.equal(config.data.options.video, false);
    assert.deepEqual(config.data.options.challenges, opts.challenges);
  });
  assert.equal((await post(created.data.slug, videoOptions)).status, 403);
  assert.equal((await post(created.data.slug, { challenge: 'Fake' })).status, 400);
  const submitted = await post(created.data.slug, { challenge: 'Prvi ples' });
  const taskGallery = await get(prefix + '/media');
  check('disabled video, challenge enforcement and photo label', () => {
    assert.equal(submitted.status, 201);
    assert.equal(taskGallery.data[0].challenge, 'Prvi ples');
  });
  const visitor = randomUUID(),
    heart = prefix + '/heart/' + submitted.data.id;
  assert.equal((await submit(heart, { visitor, liked: true })).data.hearts, 1);
  assert.equal((await submit(heart, { visitor, liked: true })).data.hearts, 1);
  assert.equal((await submit(heart, { visitor, liked: false })).data.hearts, 0);
  const bytes = await mf.dispatchFetch(url + prefix + '/original/' + submitted.data.id);
  assert.equal(bytes.status, 403);
  assert.equal(config.data.options.zip, false);
  assert.equal(submitted.data.status, 'approved');
  assert.equal(
    (
      await submit(prefix + '/book', {
        visitor,
        guest: 'Ivan',
        message: 'Bravo!',
      })
    ).status,
    200
  );
  await submit(prefix + '/book', {
    visitor,
    guest: 'Ivan',
    message: 'Sretno!',
  });
  const book = await get(prefix + '/book');
  check('hearts, guest originals blocked and single note per visitor', () => {
    assert.equal(book.data.length, 1);
    assert.equal(book.data[0].message, 'Sretno!');
  });
  assert.equal(
    (await submit(editPath, { options: { tasks: true, challenges: [] } }, true)).status,
    400
  );
  assert.equal(
    (await submit(editPath, { options: { cover: 'javascript:alert(1)' } }, true)).status,
    400
  );
  assert.equal(
    (await submit(editPath, { options: { gallery: false, photos: false } }, true)).status,
    200
  );
  assert.equal((await post(created.data.slug)).status, 403);
  assert.equal((await submit(heart, { visitor, liked: true })).status, 403);
  assert.equal((await get(prefix + '/book')).status, 403);
  const hidden = await get(prefix + '/media');
  check('edited settings enforce guest permissions', () => assert.equal(hidden.status, 403));
  const issue = async (email) => {
    const { challenge, status } = await call('/account/code', { email });
    assert.equal(status, 200);
    return { challenge, code: mailCode };
  };
  const login = async (email) => {
    const pair = await issue(email);
    const r = await call('/account/verify', pair);
    assert.equal(r.status, 200);
    assert.ok(r.token);
    assert.equal((await call('/account/verify', pair)).status, 400);
    return r.token;
  };
  const alice = await login('Alice@example.com');
  assert.equal((await call('/account/code', { email: 'alice@example.com' })).status, 429);
  assert.equal((await call('/account/me')).status, 401);
  assert.equal((await call('/account/me', undefined, alice)).event, null);
  check('verified email, single use and resend limits', () => assert.equal(typeof alice, 'string'));
  const cover =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAAMAAwDAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAcI/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnJD2bwAAH//Z';
  const orgs = await call('/admin/organizers', undefined, adminToken);
  const oid = Object.values(orgs).find((v) => v.email === 'alice@example.com').id;
  const grant = '/admin/organizers/' + oid;
  assert.equal((await call(grant + '/approve', {}, alice)).status, 401);
  assert.equal((await call('/account/events', { name: 'No' }, alice)).status, 403);
  assert.equal((await call(grant + '/approve', {}, adminToken)).status, 200);
  assert.equal((await call(grant + '/revoke', {}, adminToken)).status, 200);
  assert.equal((await call('/account/events', { name: 'No' }, alice)).status, 403);
  assert.equal((await call(grant + '/approve', {}, adminToken)).status, 200);
  assert.equal((await call('/account/me', undefined, alice)).canCreate, true);
  const entry = await call(
    '/account/events',
    {
      name: 'Ana & Ivan',
      eventDate: '2030-10-10',
      slug: 'fake',
      options: { cover },
      retentionDays: 0,
      owner_id: 999,
    },
    alice
  );
  assert.equal(entry.status, 201);
  assert.equal((await call('/account/me', undefined, alice)).canCreate, false);
  assert.equal((await call(grant + '/approve', {}, adminToken)).status, 409);
  assert.equal(
    (await db.prepare('SELECT state FROM event_permissions WHERE organizer_id=?').bind(oid).first())
      .state,
    'used'
  );
  assert.notEqual(entry.slug, 'fake');
  assert.equal(entry.retentionDays, 30);
  assert.equal((await call('/account/events', { name: 'Duplicate' }, alice)).status, 409);
  const route = '/account/events/' + entry.id;
  const keyOf = (url) => new URL(url).pathname.slice(1);
  const firstCover = keyOf(entry.options.cover);
  assert.ok(await r2.head(firstCover));
  assert.equal(entry.options.coverKey, undefined);
  const same = await call(
    route,
    { options: { ...entry.options, coverKey: 'covers/other.jpg' } },
    alice
  );
  assert.equal(same.options.cover, entry.options.cover);
  const replacement = await call(route, { options: { cover } }, alice);
  assert.equal(await r2.head(firstCover), null);
  const newKey = keyOf(replacement.options.cover);
  assert.ok(await r2.head(newKey));
  check('R2 cover creation and replacement', () => assert.notEqual(firstCover, newKey));
  assert.equal(
    (await call(route, { options: { cover: 'data:image/jpeg;base64,ZmFrZQ==' } }, alice)).status,
    400
  );
  assert.ok(await r2.head(newKey));
  assert.equal(
    (await call(route, { name: 'Ana i Ivan', options: { book: true } }, alice)).options.book,
    true
  );
  assert.equal(await r2.head(newKey), null);
  check('cover rejection and removal', () => assert.ok(newKey));
  const doomed = await submit('/admin/events', { name: 'Cover', options: { cover } }, true);
  const deleted = await mf.dispatchFetch(url + '/admin/events/' + doomed.data.id, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + adminToken },
  });
  assert.equal(deleted.status, 200);
  assert.equal(await r2.head(keyOf(doomed.data.options.cover)), null);
  check('deleting event removes its cover', () => assert.equal(deleted.status, 200));
  const bob = await login('bob@example.com');
  assert.equal((await call(route, { name: 'Wrong' }, bob)).status, 404);
  assert.equal((await call('/account/events/1', { name: 'Wrong' }, alice)).status, 404);
  assert.equal((await call('/admin/events', undefined, bob)).status, 401);
  assert.equal((await call('/account/me', undefined, bob)).event, null);
  check('owner isolation and event settings', () => assert.ok(entry.id));
  await call('/account/logout', {}, alice);
  assert.equal((await call('/account/me', undefined, alice)).status, 401);
  await db.prepare('DELETE FROM login_limits').run();
  const again = await login('alice@example.com');
  const me = await call('/account/me', undefined, again);
  assert.equal(me.event.name, 'Ana i Ivan');
  const candidate = Object.values(orgs).find((v) => v.email === 'admin@gmail.com');
  const route2 = '/admin/organizers/' + candidate.id + '/approve';
  assert.equal((await call(route2, {}, adminToken)).status, 200);
  const attempts = await Promise.all(
    ['One', 'Two'].map((name) => call('/account/events', { name }, regular.token))
  );
  assert.deepEqual(attempts.map((r) => r.status).sort(), [201, 409]);
  const eventId = attempts.find((r) => r.status === 201).id;
  await db.prepare('DELETE FROM events WHERE id=?').bind(eventId).run();
  assert.equal((await call('/account/events', { name: 'Reuse' }, regular.token)).status, 403);
  console.log('One successful concurrent creation, no reuse after deletion.');
  const googleLogin = async (sub, email, verified = true) =>
    call('/account/google', {
      credential: await sign(sub, 'login', 'test-client', email, verified),
    });
  const gmail = 'legacy@gmail.com';
  await login(gmail);
  const old = await db.prepare('SELECT id FROM organizers WHERE email=?').bind(gmail).first();
  assert.equal((await googleLogin('bad', gmail, false)).status, 401);
  assert.equal((await googleLogin('other', 'bob@example.com')).status, 409);
  assert.equal(
    (await call('/admin/organizers/' + old.id + '/approve', {}, adminToken)).status,
    200
  );
  const linked = await googleLogin('legacy-id', 'Legacy@gmail.com');
  assert.equal(linked.status, 200);
  assert.equal((await call('/account/me', undefined, linked.token)).canCreate, true);
  const saved = await call('/account/events', { name: 'Legacy event' }, linked.token);
  assert.equal(saved.status, 201);
  // Reproduce a pre-migration organizer with an existing event.
  await db.prepare('UPDATE organizers SET google_sub=NULL WHERE id=?').bind(old.id).run();
  for (let i = 0; i < 2; i++) {
    const session = await googleLogin('legacy-id', gmail);
    assert.equal(session.status, 200);
    const profile = await call('/account/me', undefined, session.token);
    assert.equal(profile.event.id, saved.id);
    assert.equal(profile.canCreate, false);
    assert.equal((await call('/admin/organizers', undefined, session.token)).status, 401);
  }
  assert.equal((await googleLogin('different-sub', gmail)).status, 409);
  const match = await db
    .prepare('SELECT id,google_sub FROM organizers WHERE email=?')
    .bind(gmail)
    .first();
  assert.equal(match.id, old.id);
  assert.equal(match.google_sub, 'legacy-id');
  check('verified Gmail links once and preserves owner, event and permissions', () =>
    assert.ok(match.id)
  );
  await db.prepare('UPDATE organizer_sessions SET expires=0').run();
  assert.equal((await call('/account/me', undefined, again)).status, 401);
  check('returning account, logout and session expiry', () => assert.equal(me.event.id, entry.id));
  const attempt = await issue('limit@example.com');
  for (let i = 0; i < 5; i++)
    assert.equal(
      (
        await call('/account/verify', {
          ...attempt,
          code: attempt.code === '000000' ? '111111' : '000000',
        })
      ).status,
      400
    );
  assert.equal((await call('/account/verify', attempt)).status, 400);
  const expiredCode = await issue('expired@example.com');
  await db.prepare('UPDATE login_codes SET expires=0').run();
  assert.equal((await call('/account/verify', expiredCode)).status, 400);
  check('expired codes and failed attempt limit', () => assert.ok(expiredCode.challenge));
  await db.prepare('DELETE FROM login_limits').run();
  const single = await call('/account/admin-nonce', {});
  const auth = {
    credential: await sign('admin', single.nonce),
    dashboard: true,
  };
  const privileged = await call('/account/google', auth);
  assert.equal(privileged.role, 'admin');
  assert.equal((await call('/admin/organizers', undefined, privileged.token)).status, 200);
  assert.equal((await call('/account/me', undefined, privileged.token)).status, 401);
  assert.equal((await call('/account/google', auth)).status, 401);
  const buyer = await call('/account/google', {
    credential: await sign('buyer', 'test'),
    dashboard: true,
    role: 'admin',
  });
  assert.equal((await call('/admin/organizers', undefined, buyer.token)).status, 401);
  check('dashboard Google session and nonce replay', () => assert.equal(buyer.status, 200));
  const readBuyer = async () =>
    Object.values(await call('/admin/organizers', undefined, adminToken)).find(
      (u) => u.email === 'buyer@gmail.com'
    );
  const customer = await readBuyer();
  const base = '/admin/organizers/' + customer.id;
  const pack = {
    plan: 'standard',
    gb: 10,
    days: 60,
    paid: true,
    priceCents: 1399,
    extraDays: 0,
    note: 'internal-only',
    revision: '',
    eventId: null,
  };
  const update = (body, token = adminToken) => call(base + '/package', body, token);
  assert.equal((await update(pack, buyer.token)).status, 401);
  for (const bad of [
    { days: 0 },
    { priceCents: 1.5 },
    { gb: 100 },
    { extraDays: 30 },
    { note: 'z'.repeat(1001) },
  ])
    assert.equal((await update({ ...pack, ...bad })).status, 400);
  assert.equal((await update(pack)).status, 200);
  assert.equal((await update(pack)).status, 409);
  assert.ok((await readBuyer()).paidAt);
  const info = await call('/account/me', undefined, buyer.token);
  assert.equal(info.canCreate, false);
  assert.equal(info.packageGb, 10);
  assert.ok(!JSON.stringify(info).includes('internal-only'));
  const details = {
    name: 'Package test',
    eventDate: '2032-01-01',
    retentionDays: 90,
  };
  assert.equal((await call(base + '/events', details, adminToken)).status, 403);
  assert.equal((await call('/account/requests/setup', {}, buyer.token)).status, 403);
  assert.equal((await call(base + '/approve', {}, adminToken)).status, 200);
  assert.equal((await call('/account/requests/setup', {}, buyer.token)).status, 200);
  assert.equal((await readBuyer()).helpRequested, 1);
  assert.equal((await call('/account/me', undefined, buyer.token)).helpRequested, true);
  assert.equal((await call(base + '/events', details, buyer.token)).status, 401);
  const createdFor = await call(base + '/events', details, adminToken);
  assert.equal(createdFor.status, 201);
  assert.equal((await readBuyer()).helpRequested, 0);
  assert.equal(createdFor.retentionDays, 60);
  assert.equal(createdFor.storageLimitBytes, 10 * 1024 ** 3);
  assert.equal((await call('/account/me', undefined, buyer.token)).event.id, createdFor.id);
  assert.equal((await call('/account/events', details, buyer.token)).status, 409);
  assert.equal(
    (await call('/account/events/' + createdFor.id, { eventDate: '2033-01-01' }, buyer.token))
      .status,
    403
  );
  const current = await readBuyer();
  assert.equal(current.expiresAt, '2032-03-01T00:00:00Z');
  assert.equal((await call('/account/requests/extension', { days: 30 }, buyer.token)).status, 200);
  assert.equal((await readBuyer()).extensionDays, 30);
  assert.equal((await call('/account/me', undefined, buyer.token)).event.retentionDays, 60);
  const change = {
    ...pack,
    eventId: current.eventId,
    revision: current.revision,
    gb: 20,
    extraDays: 30,
  };
  assert.equal((await update(change)).status, 200);
  assert.equal((await readBuyer()).expiresAt, '2032-03-31T00:00:00Z');
  assert.equal((await readBuyer()).extensionDays, 0);
  const after = (await call('/account/me', undefined, buyer.token)).event;
  assert.equal(after.retentionDays, 90);
  assert.equal(after.storageLimitBytes, 20 * 1024 ** 3);
  const guest = await call('/events/' + after.slug);
  assert.equal(guest.retentionDays, 90);
  assert.ok(!JSON.stringify(guest).includes('internal-only'));
  check('package validation, admin creation, quota, extension and privacy', () =>
    assert.equal(guest.status, 200)
  );
  await db
    .prepare(
      "INSERT INTO photos(event_id,r2_key,content_type,file_size) VALUES (?,'large/test','image/jpeg',?)"
    )
    .bind(after.id, 6 * 1024 ** 3)
    .run();
  const version = (await readBuyer()).revision;
  assert.equal((await update({ ...change, gb: 5, revision: version })).status, 409);
  assert.equal((await readBuyer()).gb, 20);
  await db
    .prepare("UPDATE events SET event_date=date('now','-75 days') WHERE id=?")
    .bind(after.id)
    .run();
  assert.equal((await call('/events/' + after.slug)).active, true);
  assert.equal((await update({ ...change, extraDays: 0, revision: version })).status, 200);
  assert.equal((await call('/events/' + after.slug)).active, false);
  assert.equal((await post(after.slug)).status, 403);
  const own = await call('/account/google', {
    credential: await sign('own', 'test'),
    dashboard: true,
  });
  const owner = Object.values(await call('/admin/organizers', undefined, adminToken)).find(
    (u) => u.email === 'own@gmail.com'
  );
  const rootPath = '/admin/organizers/' + owner.id;
  assert.equal((await call(rootPath + '/package', pack, adminToken)).status, 200);
  assert.equal((await call(rootPath + '/approve', {}, adminToken)).status, 200);
  const ownEvent = await call('/account/events', { ...details, gb: 20, extraDays: 90 }, own.token);
  assert.equal(ownEvent.retentionDays, 60);
  assert.equal(ownEvent.storageLimitBytes, 10 * 1024 ** 3);
  check('owner package enforcement, downgrade guard and gallery expiration', () =>
    assert.equal(ownEvent.status, 201)
  );
  const archive = '/account/events/' + ownEvent.id + '/archive';
  const uploaded = await post(ownEvent.slug);
  assert.equal(uploaded.status, 201);
  const original = archive + '/' + uploaded.data.id;
  const adminArchive = '/admin/events/' + ownEvent.id + '/archive';
  assert.equal((await call(adminArchive)).status, 401);
  assert.equal((await call(adminArchive, undefined, own.token)).status, 401);
  assert.equal((await call(adminArchive, undefined, adminToken)).items.length, 1);
  const adminDownload = await mf.dispatchFetch(url + adminArchive + '/' + uploaded.data.id, {
    headers: { Authorization: 'Bearer ' + adminToken },
  });
  assert.equal(adminDownload.status, 200);
  assert.deepEqual(Buffer.from(await adminDownload.arrayBuffer()), png);
  assert.equal(
    (await call('/events/' + ownEvent.slug + '/original/' + uploaded.data.id)).status,
    403
  );
  check(
    'manual setup and extension requests, admin-only archive and guest download restriction',
    () => assert.equal(uploaded.data.status, 'approved')
  );
  assert.equal((await call(archive)).status, 401);
  assert.equal((await call(original, undefined, buyer.token)).status, 404);
  assert.equal(
    (await call('/account/events/' + after.id + '/archive', undefined, buyer.token)).status,
    404
  );
  const report = (await call('/account/me', undefined, own.token)).event;
  assert.equal(report.usedBytes, png.length);
  assert.equal(report.available, true);
  assert.equal(report.expiresAt, '2032-03-01T00:00:00Z');
  const files = (await call(archive, undefined, own.token)).items;
  assert.equal(files.length, 1);
  assert.equal(files[0].mime, 'image/png');
  const download = await mf.dispatchFetch(url + original, {
    headers: { Authorization: 'Bearer ' + own.token },
  });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
  await db.prepare("UPDATE photos SET status='rejected' WHERE id=?").bind(uploaded.data.id).run();
  assert.equal((await call(original, undefined, own.token)).status, 404);
  assert.equal((await call(archive, undefined, own.token)).items.length, 0);
  check('owner-only archive, usage, expiry and rejected media', () =>
    assert.equal(report.totalPhotos, 1)
  );
  const ownerGallery = '/account/events/' + ownEvent.id + '/gallery';
  const id = uploaded.data.id;
  assert.equal((await call(ownerGallery)).status, 401);
  assert.equal((await call(ownerGallery, undefined, buyer.token)).status, 404);
  assert.equal((await call(ownerGallery, { action: 'show', ids: [id] }, buyer.token)).status, 404);
  assert.equal((await call(ownerGallery + '?kind=video', undefined, own.token)).items.length, 0);
  assert.equal(
    (await call(ownerGallery + '?kind=photo', undefined, own.token)).items[0].hidden,
    true
  );
  assert.equal((await call(archive + '?includeHidden=1', undefined, own.token)).items.length, 1);
  const hiddenOriginal = await mf.dispatchFetch(url + original + '?includeHidden=1', {
    headers: { Authorization: 'Bearer ' + own.token },
  });
  assert.equal(hiddenOriginal.status, 200);
  assert.deepEqual(Buffer.from(await hiddenOriginal.arrayBuffer()), png);
  assert.equal(
    (await call(ownerGallery, { action: 'show', ids: [id, 999999] }, own.token)).status,
    404
  );
  assert.equal((await call(ownerGallery, undefined, own.token)).items[0].hidden, true);
  assert.equal((await call(ownerGallery, { action: 'show', ids: [id] }, own.token)).status, 200);
  assert.equal((await call(archive, undefined, own.token)).items.length, 1);
  assert.equal((await call(ownerGallery, { action: 'hide', ids: [id] }, own.token)).status, 200);
  assert.equal((await call(archive, undefined, own.token)).items.length, 0);
  const stored = await db.prepare('SELECT r2_key FROM photos WHERE id=?').bind(id).first();
  assert.ok(await r2.head(stored.r2_key));
  assert.equal((await call(ownerGallery, { action: 'delete', ids: [id] }, own.token)).status, 200);
  assert.equal(await r2.head(stored.r2_key), null);
  assert.equal((await call(ownerGallery, undefined, own.token)).items.length, 0);
  assert.equal((await call('/account/me', undefined, own.token)).event.totalMedia, 0);
  await db.prepare('UPDATE events SET is_active=0 WHERE id=?').bind(ownEvent.id).run();
  assert.equal((await call(ownerGallery, undefined, own.token)).status, 404);
  check('gallery ownership, media filters, hidden originals, moderation and R2 deletion', () =>
    assert.ok(stored)
  );
  assert.equal((await call('/admin/logout', {}, adminToken)).status, 200);
  assert.equal((await call('/admin/organizers', undefined, adminToken)).status, 401);
  console.log('All backend upload integration tests passed.');
} finally {
  await mf.dispose();
}
