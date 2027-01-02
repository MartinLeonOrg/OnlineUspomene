import { adminSession, permissions } from './permissions.js';
import { account } from './account.js';
import { readArchive } from './archive.js';
import { options, interaction } from './options.js';
import { uploadPhoto, DAYS, AVAILABLE, isAvailable, mediaKind } from './upload.js';

const ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:4200',
  'https://onlineuspomene.netlify.app',
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: getCorsHeaders(request),
      });
    }

    try {
      if (url.pathname.startsWith('/account/'))
        return await account(request, env, url.pathname, jsonResponse, {
          adminCreateEvent,
          adminUpdateEvent,
          mapEventRow,
          getCorsHeaders,
        });
      // -----------------------------------------------------------------
      // ADMIN API — everything under /admin/* requires a Google admin session
      // -----------------------------------------------------------------
      if (url.pathname.startsWith('/admin/')) {
        const admin = await adminSession(request, env);
        if (!admin) {
          return jsonResponse(request, { error: 'Neautoriziran pristup.' }, 401);
        }

        const response = await permissions(
          request,
          env.online_uspomene_db,
          url.pathname,
          admin,
          jsonResponse
        );
        if (response) return response;
        const archive = url.pathname.match(/^\/admin\/events\/(\d+)\/archive(?:\/(\d+))?$/);
        if (archive && request.method === 'GET') {
          const id = Number(archive[1]);
          const event = await env.online_uspomene_db
            .prepare('SELECT id FROM events WHERE id=?')
            .bind(id)
            .first();
          if (!event) return jsonResponse(request, { error: 'Događaj nije pronađen.' }, 404);
          return readArchive(request, env, id, archive[2], jsonResponse, getCorsHeaders, true);
        }
        const forOwner = url.pathname.match(/^\/admin\/organizers\/(\d+)\/events$/);
        if (forOwner && request.method === 'POST') {
          const id = Number(forOwner[1]);
          if (!Number.isSafeInteger(id) || id < 1)
            return jsonResponse(request, { error: 'Neispravan korisnik.' }, 400);
          return await adminCreateEvent(request, env, id);
        }
        const adminEventActivateMatch = url.pathname.match(/^\/admin\/events\/([^/]+)\/activate$/);
        const adminEventDeactivateMatch = url.pathname.match(
          /^\/admin\/events\/([^/]+)\/deactivate$/
        );
        const adminEventRegenSlugMatch = url.pathname.match(
          /^\/admin\/events\/([^/]+)\/regenerate-slug$/
        );
        const adminEventQrHistoryMatch = url.pathname.match(
          /^\/admin\/events\/([^/]+)\/qr-history$/
        );
        const adminEventPhotosMatch = url.pathname.match(/^\/admin\/events\/([^/]+)\/photos$/);
        const adminEventGuestsMatch = url.pathname.match(/^\/admin\/events\/([^/]+)\/guests$/);
        const adminPhotoApproveMatch = url.pathname.match(/^\/admin\/photos\/([^/]+)\/approve$/);
        const adminPhotoRejectMatch = url.pathname.match(/^\/admin\/photos\/([^/]+)\/reject$/);
        const adminPhotoMatch = url.pathname.match(/^\/admin\/photos\/([^/]+)$/);
        const adminPhotosListMatch = url.pathname === '/admin/photos';
        const adminGuestMatch = url.pathname.match(/^\/admin\/guests\/([^/]+)$/);
        // NOTE: this generic match must be checked AFTER all the more specific
        // /admin/events/:id/... patterns above, or it would swallow them.
        const adminEventMatch = url.pathname.match(/^\/admin\/events\/([^/]+)$/);

        if (url.pathname === '/admin/dashboard' && request.method === 'GET') {
          return await adminGetDashboard(request, env);
        }

        if (url.pathname === '/admin/events' && request.method === 'GET') {
          return await adminListEvents(request, env);
        }

        if (url.pathname === '/admin/events' && request.method === 'POST') {
          return await adminCreateEvent(request, env);
        }

        if (adminEventActivateMatch && request.method === 'POST') {
          return await adminSetEventActive(request, env, adminEventActivateMatch[1], true);
        }

        if (adminEventDeactivateMatch && request.method === 'POST') {
          return await adminSetEventActive(request, env, adminEventDeactivateMatch[1], false);
        }

        if (adminEventRegenSlugMatch && request.method === 'POST') {
          return await adminRegenerateSlug(request, env, adminEventRegenSlugMatch[1]);
        }

        if (adminEventQrHistoryMatch && request.method === 'GET') {
          return await adminGetQrHistory(request, env, adminEventQrHistoryMatch[1]);
        }

        if (adminEventPhotosMatch && request.method === 'GET') {
          return await adminGetEventPhotos(request, env, adminEventPhotosMatch[1]);
        }

        // GET /admin/photos?status=pending|approved|rejected  (omit status for all)
        // Cross-event moderation queue — without this the admin has no way to
        // see "everything waiting for review" without opening every event.
        if (adminPhotosListMatch && request.method === 'GET') {
          return await adminListPhotos(request, env, url);
        }

        if (adminEventGuestsMatch && request.method === 'GET') {
          return await adminListGuests(request, env, adminEventGuestsMatch[1]);
        }

        if (adminEventGuestsMatch && request.method === 'POST') {
          return await adminCreateGuest(request, env, adminEventGuestsMatch[1]);
        }

        if (adminPhotoApproveMatch && request.method === 'POST') {
          return await adminSetPhotoStatus(request, env, adminPhotoApproveMatch[1], 'approved');
        }

        if (adminPhotoRejectMatch && request.method === 'POST') {
          return await adminSetPhotoStatus(request, env, adminPhotoRejectMatch[1], 'rejected');
        }

        if (adminPhotoMatch && request.method === 'DELETE') {
          return await adminDeletePhoto(request, env, adminPhotoMatch[1]);
        }

        if (adminGuestMatch && request.method === 'POST') {
          return await adminUpdateGuest(request, env, adminGuestMatch[1]);
        }

        if (adminGuestMatch && request.method === 'DELETE') {
          return await adminDeleteGuest(request, env, adminGuestMatch[1]);
        }

        if (adminEventMatch && request.method === 'POST') {
          return await adminUpdateEvent(request, env, adminEventMatch[1]);
        }

        if (adminEventMatch && request.method === 'DELETE') {
          return await adminDeleteEvent(request, env, adminEventMatch[1]);
        }

        return jsonResponse(request, { error: 'Ruta nije pronađena.' }, 404);
      }

      // -----------------------------------------------------------------
      // PUBLIC / GUEST API — unchanged routes
      // -----------------------------------------------------------------
      const extra = url.pathname.match(/^\/events\/([^/]+)\/(book|heart|original)(?:\/(\d+))?$/);
      if (extra)
        return await interaction(
          request,
          env,
          decodeURIComponent(extra[1]),
          extra[2],
          extra[3],
          jsonResponse
        );
      const eventMatch = url.pathname.match(/^\/events\/([^/]+)$/);

      const uploadMatch = url.pathname.match(/^\/events\/([^/]+)\/upload$/);
      const photosMatch = url.pathname.match(/^\/events\/([^/]+)\/(photos|media)$/);
      const mediaUploadMatch = url.pathname.match(/^\/events\/([^/]+)\/media\/upload$/);
      if (request.method === 'POST' && mediaUploadMatch) {
        return await uploadPhoto(
          request,
          env,
          decodeURIComponent(mediaUploadMatch[1]),
          jsonResponse,
          true
        );
      }

      if (request.method === 'GET' && eventMatch) {
        return await getEvent(request, env, decodeURIComponent(eventMatch[1]));
      }
      if (request.method === 'POST' && uploadMatch) {
        return await uploadPhoto(request, env, decodeURIComponent(uploadMatch[1]), jsonResponse);
      }
      if (request.method === 'GET' && photosMatch) {
        return await getEventPhotos(
          request,
          env,
          decodeURIComponent(photosMatch[1]),
          photosMatch[2] === 'media'
        );
      }
      // Old presigned upload APIs deliberately cannot bypass the new limits.
      if (
        (request.method === 'POST' &&
          (url.pathname === '/presign' ||
            /^\/events\/[^/]+\/(presign|photos)$/.test(url.pathname))) ||
        url.pathname === '/photos'
      ) {
        return jsonResponse(
          request,
          {
            error: 'Stari API nije dostupan. Osvježite aplikaciju za novi upload.',
          },
          410
        );
      }

      return jsonResponse(
        request,
        {
          error: 'Ruta nije pronađena.',
        },
        404
      );
    } catch (error) {
      console.error(error);

      return jsonResponse(
        request,
        {
          error: 'Dogodila se greška na poslužitelju.',
        },
        500
      );
    }
  },
};

// =============================================================================
// GUEST-FACING HANDLERS (unchanged except getEventPhotos, noted below)
// =============================================================================

async function getEventPhotos(request, env, slug, includeMedia = false) {
  const event = await env.online_uspomene_db
    .prepare(
      `
      SELECT id, options_json, is_active, (${AVAILABLE}) AS available
      FROM events
      WHERE slug = ?
      LIMIT 1
    `
    )
    .bind(slug)
    .first();

  if (!event) {
    return jsonResponse(request, { error: 'Događaj nije pronađen.' }, 404);
  }

  if (!isAvailable(event)) {
    return jsonResponse(request, { error: 'Događaj nije aktivan ili je galerija istekla.' }, 403);
  }

  const settings = options(JSON.parse(event.options_json));
  if (!settings.gallery) return jsonResponse(request, { error: 'Galerija je isključena.' }, 403);
  // Photos are visible to guests immediately after upload — no admin
  // approval required. Rejected/hidden media stays out of the public gallery.
  const result = await env.online_uspomene_db
    .prepare(
      `
      SELECT
        id,
        challenge,
        ${settings.hearts ? '(SELECT COUNT(*) FROM photo_hearts WHERE photo_id=photos.id)' : '0'} AS hearts,
        r2_key,
        original_name,
        content_type,
        file_size,
        guest_name,
        message,
        status,
        created_at
      FROM photos
      WHERE event_id = ? AND upload_state = 'ready' AND status != 'rejected'
      ${includeMedia ? '' : photoOnly('content_type')}
      ORDER BY created_at DESC
    `
    )
    .bind(event.id)
    .all();

  const photos = result.results.map((photo) => ({
    id: photo.id,
    challenge: photo.challenge,
    hearts: photo.hearts,
    key: photo.r2_key,
    url: `${env.BUCKET_PUBLIC_URL}/${photo.r2_key}`,
    originalName: photo.original_name,
    contentType: photo.content_type,
    mediaType: mediaKind(photo.content_type),
    fileSize: photo.file_size,
    guestName: photo.guest_name,
    message: photo.message,
    status: photo.status,
    uploaded: photo.created_at,
  }));

  return jsonResponse(request, photos);
}

async function getEvent(request, env, slug) {
  if (!slug) {
    return jsonResponse(request, { error: 'Nedostaje oznaka događaja.' }, 400);
  }

  const event = await env.online_uspomene_db
    .prepare(
      `
      SELECT
        id,
        slug,
        name,
        event_date,
        options_json,is_active, ${DAYS} AS retention_days, storage_limit_bytes, (${AVAILABLE}) AS available
      FROM events
      WHERE slug = ?
      LIMIT 1
    `
    )
    .bind(slug)
    .first();

  if (!event) {
    return jsonResponse(request, { error: 'Događaj nije pronađen.' }, 404);
  }

  return jsonResponse(request, {
    id: event.id,
    slug: event.slug,
    name: event.name,
    eventDate: event.event_date,
    active: isAvailable(event),
    options: options(JSON.parse(event.options_json)),
    retentionDays: event.retention_days,
    storageLimitBytes: event.storage_limit_bytes,
  });
}

// =============================================================================
// ADMIN HANDLERS (new) — all require checked in fetch() above
// =============================================================================

// SQL is constructed only from constant internal column names.
function photoOnly(column) {
  return `AND COALESCE(${column}, '') NOT LIKE 'video/%' AND COALESCE(${column}, '') NOT LIKE 'audio/%'`;
}

function includeAllMedia(request) {
  return new URL(request.url).searchParams.get('includeMedia') === '1';
}

async function adminGetDashboard(request, env) {
  const [totalEventsRow, activeEventsRow, photoCounts] = await Promise.all([
    env.online_uspomene_db.prepare(`SELECT COUNT(*) AS n FROM events`).first(),
    env.online_uspomene_db.prepare(`SELECT COUNT(*) AS n FROM events WHERE (${AVAILABLE})`).first(),
    env.online_uspomene_db
      .prepare(
        `
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status = 'pending'  THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
          SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected
        FROM photos WHERE upload_state = 'ready'
      `
      )
      .first(),
  ]);

  const recentPhotosResult = await env.online_uspomene_db
    .prepare(
      `
      SELECT p.id, p.r2_key, p.guest_name, p.status, p.created_at, p.content_type,
             e.name AS event_name, e.slug AS event_slug
      FROM photos p
      JOIN events e ON e.id = p.event_id
      WHERE p.upload_state = 'ready'
      ${includeAllMedia(request) ? '' : photoOnly('p.content_type')}
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT 8
    `
    )
    .all();

  // R2 (S3-compatible API) has no single "bucket size" endpoint, so this
  // sums every object's size via paginated ListObjectsV2. Fine at MVP scale;
  // if the bucket gets large, move this behind a cron trigger that caches
  // the total instead of recomputing it on every dashboard load.
  let usedBytes = 0;
  try {
    usedBytes = await listAllObjectSizes(env);
  } catch (err) {
    console.error('R2 usage calculation failed:', err);
  }

  const recentPhotos = recentPhotosResult.results.map((p) => ({
    id: p.id,
    guest: p.guest_name || 'Gost',
    event: p.event_name,
    eventSlug: p.event_slug,
    status: p.status,
    time: p.created_at,
    mediaType: mediaKind(p.content_type),
    contentType: p.content_type,
    url: `${env.BUCKET_PUBLIC_URL}/${p.r2_key}`,
  }));

  return jsonResponse(request, {
    stats: {
      totalEvents: totalEventsRow.n,
      activeEvents: activeEventsRow.n,
      totalPhotos: photoCounts.total || 0,
      pendingPhotos: photoCounts.pending || 0,
      approvedPhotos: photoCounts.approved || 0,
      rejectedPhotos: photoCounts.rejected || 0,
      storage: {
        usedGB: usedBytes / 1024 ** 3,
        totalGB: 100, // adjust to your actual R2 plan/quota
      },
    },
    recentPhotos,
  });
}

async function adminListEvents(request, env) {
  const result = await env.online_uspomene_db
    .prepare(
      `
      SELECT
        e.*, (${AVAILABLE}) AS available,
        CASE WHEN ${DAYS}>0 THEN strftime('%Y-%m-%dT%H:%M:%SZ',COALESCE(event_date,created_at),'+'||${DAYS}||' days') END AS expires_at,
        (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id AND p.upload_state = 'ready') AS total_photos,
        (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id AND p.upload_state = 'ready' AND p.status = 'pending') AS pending_photos,
        (SELECT COUNT(*) FROM guests g WHERE g.event_id = e.id) AS guest_count
      FROM events e
      ORDER BY e.created_at DESC
    `
    )
    .all();

  return jsonResponse(request, result.results.map(mapEventRow));
}

// Only keys persisted by the Worker are eligible for cleanup. Never infer ownership from a URL.
function parseSettings(input) {
  const prefix = 'data:image/jpeg;base64,';
  if (typeof input?.cover !== 'string' || !input.cover.startsWith(prefix)) {
    const settings = options(input);
    return settings ? { settings } : null;
  }
  const settings = options({ ...input, cover: '' });
  const raw = input.cover.slice(prefix.length);
  if (!settings || raw.length > 2097152) return null;
  try {
    const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    if (
      bytes.length < 100 ||
      bytes[0] !== 255 ||
      bytes[1] !== 216 ||
      bytes[2] !== 255 ||
      bytes.at(-2) !== 255 ||
      bytes.at(-1) !== 217
    )
      return null;
    return { settings, bytes };
  } catch {
    return null;
  }
}
async function removeCover(env, key) {
  if (/^covers\/[a-f0-9-]{36}\.jpg$/.test(key))
    await env.PHOTOS.delete(key).catch(() => console.warn('Neuspjelo brisanje naslovnice'));
}
async function persistSettings(env, parsed, previous, save) {
  const { settings, bytes } = parsed;
  const old = JSON.parse(previous || '{}');
  let uploaded;
  if (bytes) {
    const url = new URL(env.BUCKET_PUBLIC_URL);
    if (url.protocol !== 'https:') throw new Error('Provjerite BUCKET_PUBLIC_URL');
    uploaded = 'covers/' + crypto.randomUUID() + '.jpg';
    settings.cover = env.BUCKET_PUBLIC_URL.replace(/\/+$/, '') + '/' + uploaded;
    settings.coverKey = uploaded;
    await env.PHOTOS.put(uploaded, bytes, {
      httpMetadata: { contentType: 'image/jpeg' },
    });
  } else if (settings.cover && settings.cover === old.cover) settings.coverKey = old.coverKey;
  let result;
  try {
    result = await save(JSON.stringify(settings));
  } catch (error) {
    await removeCover(env, uploaded);
    throw error;
  }
  if (!result.meta.changes) await removeCover(env, uploaded);
  else if (old.coverKey !== settings.coverKey) await removeCover(env, old.coverKey);
  return result;
}
async function adminCreateEvent(request, env, owner = null) {
  const body = await request.json().catch(() => null);

  if (!body || typeof body.name !== 'string' || !body.name.trim() || body.name.length > 200) {
    return jsonResponse(request, { error: 'Nedostaje naziv događaja.' }, 400);
  }

  const settings = parseSettings(body.options);
  if (!settings)
    return jsonResponse(request, { error: 'Provjerite postavke događaja i izazove.' }, 400);
  const retention = owner ? 30 : (body.retentionDays ?? 30);
  if (![30, 60, 90].includes(retention) || !validDate(body.eventDate)) {
    return jsonResponse(request, { error: 'Odaberite 30, 60 ili 90 dana te ispravan datum.' }, 400);
  }
  const slug = !owner && body.slug ? slugify(body.slug) : generateSlug();
  if (!slug) return jsonResponse(request, { error: 'Neispravan slug.' }, 400);

  const existing = await env.online_uspomene_db
    .prepare(`SELECT id FROM events WHERE slug = ?`)
    .bind(slug)
    .first();

  if (existing) {
    return jsonResponse(request, { error: 'Slug je već zauzet.' }, 409);
  }

  // Migration 0001 requires a unique upload_token. Older deployed schemas omit it.
  const columns = await env.online_uspomene_db.prepare('PRAGMA table_info(events)').all();
  const needsToken = columns.results.some((column) => column.name === 'upload_token');
  const db = env.online_uspomene_db;
  const tokenColumn = needsToken ? ',upload_token' : '';
  const tokenValue = needsToken ? ',lower(hex(randomblob(32)))' : '';
  const result = await persistSettings(env, settings, null, async (json) => {
    const insert = db
      .prepare(
        `INSERT INTO events(slug,name,event_date,is_active,retention_days,options_json,owner_id,plan_days,storage_limit_bytes${tokenColumn})
    SELECT ?,?,?,?,?,?,?,COALESCE((SELECT package_days FROM organizers WHERE id=?),?),
    COALESCE((SELECT package_gb*1073741824 FROM organizers WHERE id=?),5368709120)${tokenValue}
    WHERE ? IS NULL OR EXISTS (SELECT 1 FROM event_permissions WHERE organizer_id=? AND state='approved')
    ON CONFLICT(owner_id) DO NOTHING`
      )
      .bind(
        slug,
        body.name.trim(),
        body.eventDate || null,
        !owner && body.isActive === false ? 0 : 1,
        retention === 60 ? 30 : retention,
        json,
        owner,
        owner,
        retention,
        owner,
        owner,
        owner
      );
    if (!owner) return insert.run();
    // Check approval and consume it in one D1 transaction, including concurrent requests.
    const [saved] = await db.batch([
      insert,
      db
        .prepare(
          `UPDATE event_permissions SET state='used',changed_at=unixepoch()
    WHERE organizer_id=? AND state='approved' AND EXISTS (SELECT 1 FROM events WHERE owner_id=?)`
        )
        .bind(owner, owner),
      db
        .prepare(
          "DELETE FROM organizer_requests WHERE organizer_id=? AND kind='setup' AND EXISTS (SELECT 1 FROM events WHERE owner_id=?)"
        )
        .bind(owner, owner),
    ]);
    return saved;
  });
  if (!result.meta.changes) {
    const existingOwner = await db
      .prepare('SELECT id FROM events WHERE owner_id=?')
      .bind(owner)
      .first();
    if (!existingOwner)
      return jsonResponse(request, { error: 'Odobrenje više nije aktivno.' }, 403);
    return jsonResponse(request, { error: 'Već imate događaj.' }, 409);
  }
  const row = await env.online_uspomene_db
    .prepare(`SELECT * FROM events WHERE id = ?`)
    .bind(result.meta.last_row_id)
    .first();

  return jsonResponse(
    request,
    mapEventRow({ ...row, total_photos: 0, pending_photos: 0, guest_count: 0 }),
    201
  );
}

async function adminUpdateEvent(request, env, id, owner = null) {
  const body = await request.json().catch(() => ({}));
  if (!body) return jsonResponse(request, { error: 'Neispravni podaci.' }, 400);
  const fields = [];
  const values = [];

  const parsed = body.options === undefined ? undefined : parseSettings(body.options);
  if (parsed === null)
    return jsonResponse(request, { error: 'Provjerite postavke i naslovnu fotografiju.' }, 400);
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 200)
      return jsonResponse(request, { error: 'Neispravan naziv.' }, 400);
    fields.push('name = ?');
    values.push(body.name.trim());
  }
  if (owner && body.eventDate !== undefined) {
    const original = await env.online_uspomene_db
      .prepare('SELECT event_date FROM events WHERE id=? AND owner_id=?')
      .bind(id, owner)
      .first();
    if (original && (body.eventDate || null) !== original.event_date)
      return jsonResponse(request, { error: 'Za promjenu datuma javite se administratoru.' }, 403);
  }
  if (!owner && body.eventDate !== undefined) {
    if (!validDate(body.eventDate))
      return jsonResponse(request, { error: 'Neispravan datum.' }, 400);
    fields.push('event_date = ?');
    values.push(body.eventDate || null);
  }
  if (!owner && body.retentionDays !== undefined) {
    if (![0, 30, 60, 90].includes(body.retentionDays))
      return jsonResponse(request, { error: 'Neispravan rok galerije.' }, 400);
    fields.push('plan_days = CASE WHEN owner_id IS NULL THEN ? ELSE plan_days END');
    values.push(body.retentionDays);
  }

  if (!parsed && !fields.length)
    return jsonResponse(request, { error: 'Nema polja za ažuriranje.' }, 400);
  const where = 'id = ?' + (owner ? ' AND owner_id = ?' : '');
  const args = owner ? [id, owner] : [id];
  const db = env.online_uspomene_db;
  const current = await db
    .prepare('SELECT options_json FROM events WHERE ' + where)
    .bind(...args)
    .first();
  if (!current) return jsonResponse(request, { error: 'Događaj nije pronađen.' }, 404);
  fields.push("updated_at=datetime('now')");
  const save = (json) => {
    if (json !== undefined) {
      fields.push('options_json=?');
      values.push(json);
    }
    return db
      .prepare('UPDATE events SET ' + fields.join(', ') + ' WHERE ' + where + ' AND options_json=?')
      .bind(...values, ...args, current.options_json)
      .run();
  };
  const result = parsed
    ? await persistSettings(env, parsed, current.options_json, save)
    : await save();
  if (!result.meta.changes)
    return jsonResponse(request, { error: 'Događaj je promijenjen. Osvježite stranicu.' }, 409);
  const row = await env.online_uspomene_db
    .prepare(
      `
      SELECT e.*,
        (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id AND p.upload_state = 'ready') AS total_photos,
        (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id AND p.upload_state = 'ready' AND p.status = 'pending') AS pending_photos,
        (SELECT COUNT(*) FROM guests g WHERE g.event_id = e.id) AS guest_count
      FROM events e WHERE e.id = ?
    `
    )
    .bind(id)
    .first();

  return jsonResponse(request, mapEventRow(row));
}

async function adminSetEventActive(request, env, id, isActive) {
  const result = await env.online_uspomene_db
    .prepare(`UPDATE events SET is_active = ?, updated_at = datetime('now') WHERE id = ?`)
    .bind(isActive ? 1 : 0, id)
    .run();

  if (result.meta.changes === 0) {
    return jsonResponse(request, { error: 'Događaj nije pronađen.' }, 404);
  }

  return jsonResponse(request, { id, isActive });
}

// Rotates the slug (= the QR code target). The old slug is logged in
// qr_code_history so the admin can see what was invalidated and when.
async function adminRegenerateSlug(request, env, id) {
  const event = await env.online_uspomene_db
    .prepare(`SELECT slug FROM events WHERE id = ?`)
    .bind(id)
    .first();

  if (!event) {
    return jsonResponse(request, { error: 'Događaj nije pronađen.' }, 404);
  }

  const newSlug = generateSlug();

  await env.online_uspomene_db.batch([
    env.online_uspomene_db
      .prepare(`INSERT INTO qr_code_history (event_id, old_slug) VALUES (?, ?)`)
      .bind(id, event.slug),
    env.online_uspomene_db
      .prepare(
        `UPDATE events SET slug = ?, is_active = 1, updated_at = datetime('now') WHERE id = ?`
      )
      .bind(newSlug, id),
  ]);

  return jsonResponse(request, { id, slug: newSlug, isActive: true });
}

async function adminGetQrHistory(request, env, id) {
  const result = await env.online_uspomene_db
    .prepare(
      `SELECT old_slug, replaced_at FROM qr_code_history WHERE event_id = ? ORDER BY replaced_at DESC`
    )
    .bind(id)
    .all();

  return jsonResponse(request, result.results);
}

async function adminDeleteEvent(request, env, id) {
  await env.online_uspomene_db.prepare('UPDATE events SET is_active=0 WHERE id=?').bind(id).run();
  const photosResult = await env.online_uspomene_db
    .prepare(`SELECT r2_key FROM photos WHERE event_id = ?`)
    .bind(id)
    .all();

  for (const row of photosResult.results) {
    await env.PHOTOS.delete(row.r2_key);
  }

  const result = await env.online_uspomene_db
    .prepare(`DELETE FROM events WHERE id = ? RETURNING options_json`)
    .bind(id)
    .run();

  if (result.meta.changes === 0) {
    return jsonResponse(request, { error: 'Događaj nije pronađen.' }, 404);
  }

  await removeCover(env, JSON.parse(result.results[0].options_json || '{}').coverKey);
  return jsonResponse(request, { ok: true });
}

// Unlike the public /events/:slug/photos route, this returns ALL statuses
// (pending/approved/rejected) so the admin has something to moderate.
async function adminGetEventPhotos(request, env, id) {
  const result = await env.online_uspomene_db
    .prepare(
      `
      SELECT id, r2_key, original_name, content_type, file_size, guest_name, message, status, created_at
      FROM photos WHERE event_id = ? AND upload_state = 'ready'
      ${includeAllMedia(request) ? '' : photoOnly('content_type')} ORDER BY created_at DESC
    `
    )
    .bind(id)
    .all();

  const photos = result.results.map((p) => ({
    id: p.id,
    key: p.r2_key,
    url: `${env.BUCKET_PUBLIC_URL}/${p.r2_key}`,
    originalName: p.original_name,
    contentType: p.content_type,
    mediaType: mediaKind(p.content_type),
    fileSize: p.file_size,
    guestName: p.guest_name,
    message: p.message,
    status: p.status,
    uploaded: p.created_at,
  }));

  return jsonResponse(request, photos);
}

async function adminListPhotos(request, env, url) {
  const status = url.searchParams.get('status');
  const validStatuses = ['pending', 'approved', 'rejected'];

  let query = `
    SELECT p.id, p.r2_key, p.original_name, p.content_type, p.file_size,
           p.guest_name, p.message, p.status, p.created_at,
           e.id AS event_id, e.name AS event_name, e.slug AS event_slug
    FROM photos p
    JOIN events e ON e.id = p.event_id
    WHERE p.upload_state = 'ready'
  `;

  if (!includeAllMedia(request)) query += photoOnly('p.content_type');
  const bindings = [];
  const eventId = url.searchParams.get('eventId');
  if (eventId !== null) {
    const id = Number(eventId);
    if (!Number.isSafeInteger(id) || id < 1)
      return jsonResponse(request, { error: 'Neispravan događaj.' }, 400);
    query += ' AND p.event_id=?';
    bindings.push(id);
  }
  if (status && validStatuses.includes(status)) {
    query += ` AND p.status = ?`;
    bindings.push(status);
  }
  query += ` ORDER BY p.created_at DESC, p.id DESC`;

  const stmt = env.online_uspomene_db.prepare(query);
  const result = bindings.length ? await stmt.bind(...bindings).all() : await stmt.all();

  const photos = result.results.map((p) => ({
    id: p.id,
    key: p.r2_key,
    url: `${env.BUCKET_PUBLIC_URL}/${p.r2_key}`,
    originalName: p.original_name,
    contentType: p.content_type,
    mediaType: mediaKind(p.content_type),
    fileSize: p.file_size,
    guestName: p.guest_name,
    message: p.message,
    status: p.status,
    uploaded: p.created_at,
    eventId: p.event_id,
    eventName: p.event_name,
    eventSlug: p.event_slug,
  }));

  return jsonResponse(request, photos);
}

async function adminSetPhotoStatus(request, env, id, status) {
  const result = await env.online_uspomene_db
    .prepare(`UPDATE photos SET status = ? WHERE id = ? AND upload_state = 'ready'`)
    .bind(status, id)
    .run();

  if (result.meta.changes === 0) {
    return jsonResponse(request, { error: 'Fotografija nije pronađena.' }, 404);
  }

  return jsonResponse(request, { id, status });
}

async function adminDeletePhoto(request, env, id) {
  const photo = await env.online_uspomene_db
    .prepare(`SELECT r2_key FROM photos WHERE id = ? AND upload_state = 'ready'`)
    .bind(id)
    .first();

  if (!photo) {
    return jsonResponse(request, { error: 'Fotografija nije pronađena.' }, 404);
  }

  await env.PHOTOS.delete(photo.r2_key);

  await env.online_uspomene_db.prepare(`DELETE FROM photos WHERE id = ?`).bind(id).run();

  return jsonResponse(request, { ok: true });
}

async function adminListGuests(request, env, eventId) {
  const result = await env.online_uspomene_db
    .prepare(`SELECT * FROM guests WHERE event_id = ? ORDER BY name ASC`)
    .bind(eventId)
    .all();

  return jsonResponse(request, result.results.map(mapGuestRow));
}

async function adminCreateGuest(request, env, eventId) {
  const body = await request.json().catch(() => null);

  if (!body || !body.name) {
    return jsonResponse(request, { error: 'Nedostaje ime gosta.' }, 400);
  }

  const event = await env.online_uspomene_db
    .prepare(`SELECT id FROM events WHERE id = ?`)
    .bind(eventId)
    .first();

  if (!event) {
    return jsonResponse(request, { error: 'Događaj nije pronađen.' }, 404);
  }

  const result = await env.online_uspomene_db
    .prepare(
      `
      INSERT INTO guests (event_id, name, email, phone, invited, notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `
    )
    .bind(
      eventId,
      body.name,
      body.email || null,
      body.phone || null,
      body.invited === false ? 0 : 1,
      body.notes || null
    )
    .run();

  const row = await env.online_uspomene_db
    .prepare(`SELECT * FROM guests WHERE id = ?`)
    .bind(result.meta.last_row_id)
    .first();

  return jsonResponse(request, mapGuestRow(row), 201);
}

async function adminUpdateGuest(request, env, id) {
  const body = await request.json().catch(() => ({}));
  const fields = [];
  const values = [];

  for (const key of ['name', 'email', 'phone', 'notes']) {
    if (body[key] !== undefined) {
      fields.push(`${key} = ?`);
      values.push(body[key]);
    }
  }

  if (body.invited !== undefined) {
    fields.push('invited = ?');
    values.push(body.invited ? 1 : 0);
  }

  if (fields.length === 0) {
    return jsonResponse(request, { error: 'Nema polja za ažuriranje.' }, 400);
  }

  values.push(id);

  const result = await env.online_uspomene_db
    .prepare(`UPDATE guests SET ${fields.join(', ')} WHERE id = ?`)
    .bind(...values)
    .run();

  if (result.meta.changes === 0) {
    return jsonResponse(request, { error: 'Gost nije pronađen.' }, 404);
  }

  const row = await env.online_uspomene_db
    .prepare(`SELECT * FROM guests WHERE id = ?`)
    .bind(id)
    .first();

  return jsonResponse(request, mapGuestRow(row));
}

async function adminDeleteGuest(request, env, id) {
  const result = await env.online_uspomene_db
    .prepare(`DELETE FROM guests WHERE id = ?`)
    .bind(id)
    .run();

  if (result.meta.changes === 0) {
    return jsonResponse(request, { error: 'Gost nije pronađen.' }, 404);
  }

  return jsonResponse(request, { ok: true });
}

// =============================================================================
// SHARED HELPERS
// =============================================================================

function mapEventRow(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    eventDate: row.event_date,
    options: options(JSON.parse(row.options_json || '{}')),
    isActive: row.is_active === 1,
    available: row.available === undefined ? undefined : !!row.available,
    expiresAt: row.expires_at,
    totalPhotos: row.total_photos ?? 0,
    pendingPhotos: row.pending_photos ?? 0,
    guestCount: row.guest_count ?? 0,
    createdAt: row.created_at,
    managedPackage: row.owner_id != null,
    retentionDays: (row.plan_days ?? row.retention_days) + (row.extra_days || 0),
    storageLimitBytes: row.storage_limit_bytes,
  };
}

function mapGuestRow(row) {
  return {
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    invited: row.invited === 1,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

function generateSlug() {
  return crypto.randomUUID().replace(/-/g, '');
}

function slugify(text) {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

// Use the configured native R2 binding rather than S3 credentials.
async function listAllObjectSizes(env) {
  let total = 0;
  let cursor;
  do {
    const page = await env.PHOTOS.list({ cursor });
    for (const item of page.objects) total += item.size;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return total;
}

function validDate(value) {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function getCorsHeaders(request) {
  const origin = request.headers.get('Origin');

  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];

  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Upload-Id, X-Upload-Batch, X-File-Name, X-Guest-Name, X-Photo-Message, X-Challenge',
    Vary: 'Origin',
  };
}

function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...getCorsHeaders(request),
    },
  });
}
