import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let mailCode;
const mf = new Miniflare(
  convertV4MiniflareOptions({
    outboundService: async (request) => {
      assert.equal(request.url, 'https://api.resend.com/emails');
      mailCode = (await request.json()).text.match(/[0-9]{6}/)[0];
      return new Response('{}');
    },
    modules: [
      { type: 'ESModule', path: join(root, 'src/index.js') },
      { type: 'ESModule', path: join(root, 'src/account.js') },
      { type: 'ESModule', path: join(root, 'src/options.js') },
      { type: 'ESModule', path: join(root, 'src/upload.js') },
    ],
    modulesRoot: root,
    compatibilityDate: '2026-08-25',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: { online_uspomene_db: 'test-db' },
    r2Buckets: { PHOTOS: 'test-bucket' },
    bindings: {
      AUTH_FROM: 'test@example.com',
      RESEND_API_KEY: 'fake',
      ADMIN_API_KEY: 'local-test-key',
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
    'tests/live-schema-fixture.sql',
    'migrations/0002_upload_safety.sql',
    'migrations/0003_event_options.sql',
    'migrations/0004_organizers.sql',
  ]) {
    const sql = (await readFile(join(root, file), 'utf8')).replace(/^\s*--.*$/gm, '');
    for (const stmt of sql
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean))
      await db.prepare(stmt).run();
  }
  await db
    .prepare(
      "INSERT INTO events(slug,name) VALUES ('demo','Demo'),('quota','Quota'),('batch','Batch'),('closed','Closed'),('expired','Expired'),('unknown','Unknown')"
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
      "INSERT INTO photos(event_id,r2_key) SELECT id,'unknown/file' FROM events WHERE slug='unknown'"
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
      admin ? { headers: { 'X-Admin-Key': 'local-test-key' } } : undefined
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
  const svg = await post('demo', { type: 'image/svg+xml', body: Buffer.from('<svg></svg>') });
  check('SVG blocked', () => assert.equal(svg.status, 415));
  const fake = await post('demo', { body: Buffer.from('not really a PNG at all') });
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
  const stale = await mf.dispatchFetch(url + '/events/demo/presign', { method: 'POST' });
  check('old presign blocked', () => assert.equal(stale.status, 410));
  const admin = await mf.dispatchFetch(url + '/admin/events', {
    method: 'POST',
    headers: { 'X-Admin-Key': 'local-test-key', 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'New', eventDate: '2027-02-28', retentionDays: 90 }),
  });
  const event = await admin.json();
  check('admin event and retention', () => {
    assert.equal(admin.status, 201, JSON.stringify(event));
    assert.equal(event.retentionDays, 90);
    assert.equal(event.storageLimitBytes, 5368709120);
  });
  const adminList = await mf.dispatchFetch(url + '/admin/events', {
    headers: { 'X-Admin-Key': 'local-test-key' },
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
  const safari = await post('demo', { path: mediaPath, type: 'audio/mp4', body: safariVoice });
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
  const fakeVoice = await post('demo', { ...voiceOptions, body: Buffer.alloc(100) });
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
    headers: { 'X-Admin-Key': 'local-test-key' },
  });
  const afterReject = await get('/events/demo/media');
  const deletion = await mf.dispatchFetch(url + '/admin/photos/' + a.data.id, {
    method: 'DELETE',
    headers: { 'X-Admin-Key': 'local-test-key' },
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
        ...(auth ? { 'X-Admin-Key': 'local-test-key' } : {}),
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
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), png);
  assert.equal(
    (await submit(prefix + '/book', { visitor, guest: 'Ivan', message: 'Bravo!' })).status,
    200
  );
  await submit(prefix + '/book', { visitor, guest: 'Ivan', message: 'Sretno!' });
  const book = await get(prefix + '/book');
  check('hearts, original bytes and single note per visitor', () => {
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
  const call = async (path, body, token = '') => {
    const r = await mf.dispatchFetch(url + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  };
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
  const entry = await call(
    '/account/events',
    { name: 'Ana & Ivan', eventDate: '2030-10-10', slug: 'fake', retentionDays: 0, owner_id: 999 },
    alice
  );
  assert.equal(entry.status, 201);
  assert.notEqual(entry.slug, 'fake');
  assert.equal(entry.retentionDays, 30);
  assert.equal((await call('/account/events', { name: 'Duplicate' }, alice)).status, 409);
  const route = '/account/events/' + entry.id;
  assert.equal(
    (await call(route, { name: 'Ana i Ivan', options: { book: true } }, alice)).options.book,
    true
  );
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
  console.log('All backend upload integration tests passed.');
} finally {
  await mf.dispose();
}
