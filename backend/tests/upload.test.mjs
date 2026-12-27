import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: [
      { type: 'ESModule', path: join(root, 'src/index.js') },
      { type: 'ESModule', path: join(root, 'src/upload.js') },
    ],
    modulesRoot: root,
    compatibilityDate: '2026-08-25',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: { online_uspomene_db: 'test-db' },
    r2Buckets: { PHOTOS: 'test-bucket' },
    bindings: { ADMIN_API_KEY: 'local-test-key', BUCKET_PUBLIC_URL: 'https://mock-r2.invalid' },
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
  for (const file of ['tests/live-schema-fixture.sql', 'migrations/0002_upload_safety.sql']) {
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
    { id = randomUUID(), batch = randomUUID(), body = png, type = 'image/png' } = {}
  ) => {
    const response = await mf.dispatchFetch(url + '/events/' + slug + '/upload', {
      method: 'POST',
      headers: {
        'Content-Type': type,
        'Content-Length': String(body.length),
        'X-Upload-Id': id,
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
  const get = async (path) => {
    const response = await mf.dispatchFetch(url + path);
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
  const many = await Promise.all(Array.from({ length: 11 }, () => post('batch', { batch })));
  check('10 uploads per batch', () => {
    assert.equal(many.filter((x) => x.status === 201).length, 10);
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
  console.log('All backend upload integration tests passed.');
} finally {
  await mf.dispose();
}
