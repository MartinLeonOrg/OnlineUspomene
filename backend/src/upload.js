// The Worker validates and streams file bytes to its existing R2 binding.
// Do not expose a parallel unsigned/presigned upload path.
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_BATCH = 30;
const TYPES = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['video/mp4', '.mp4'],
  ['video/quicktime', '.mov'],
  ['video/webm', '.webm'],
  ['audio/webm', '.webm'],
  ['audio/mp4', '.m4a'],
  ['audio/ogg', '.ogg'],
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Retention is counted from the event date (UTC midnight), or created_at if no date.
// Existing events have retention_days=0 until an admin explicitly configures them.
export const DAYS = '(COALESCE(plan_days,retention_days)+extra_days)';
export const AVAILABLE = `is_active = 1 AND (${DAYS} = 0 OR
  datetime('now') < datetime(COALESCE(event_date, created_at), '+' || ${DAYS} || ' days'))`;

export function isAvailable(event) {
  return event.is_active === 1 && Number(event.available) === 1;
}

function readText(request, header, max, required = false) {
  let value;
  try {
    value = decodeURIComponent(request.headers.get(header) || '').trim();
  } catch {
    throw new Error('Neispravni podaci datoteke.');
  }
  if (value.length > max || (required && !value)) throw new Error('Neispravni podaci datoteke.');
  return value || null;
}

// Minimal signature validation, not a full image decoder.
export function signature(bytes) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)) return 'image/png';
  if (
    [82, 73, 70, 70].every((v, i) => bytes[i] === v) &&
    [87, 69, 66, 80].every((v, i) => bytes[i + 8] === v)
  )
    return 'image/webp';
  return null;
}

export function mediaKind(type) {
  if (type?.startsWith('video/')) return 'video';
  if (type?.startsWith('audio/')) return 'audio';
  return 'photo';
}

const LIMITS = { photo: MAX_FILE_BYTES, video: 90 * 1024 * 1024, audio: 10 * 1024 * 1024 };
const FOLDERS = { photo: 'photos', video: 'videos', audio: 'audio' };

// Container signature checks only. Audio and video tracks can share a container;
// these checks do not decode tracks or guarantee codec compatibility.
function matchesFormat(bytes, type) {
  if (mediaKind(type) === 'photo') return signature(bytes) === type;
  const ascii = String.fromCharCode(...bytes);
  if (type.endsWith('/webm'))
    return (
      [0x1a, 0x45, 0xdf, 0xa3].every((v, i) => bytes[i] === v) && /\x42\x82[\x84]webm/.test(ascii)
    );
  if (type === 'audio/ogg')
    return ascii.startsWith('OggS') && (ascii.includes('OpusHead') || ascii.includes('vorbis'));
  if (['video/mp4', 'video/quicktime', 'audio/mp4'].includes(type)) {
    if (ascii.slice(4, 8) !== 'ftyp' || bytes.length < 16) return false;
    const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
    const brand = ascii.slice(8, 12);
    return (
      boxSize >= 16 &&
      boxSize <= bytes.length &&
      /^(isom|iso[2-9]|mp4[12]|avc1|dash|M4[AVB] |qt {2}|MSNV|3gp[456])$/.test(brand)
    );
  }
  return false;
}

async function currentEvent(db, slug) {
  return db
    .prepare(
      `SELECT id, options_json,is_active, storage_limit_bytes, (${AVAILABLE}) AS available FROM events WHERE slug = ?`
    )
    .bind(slug)
    .first();
}

async function existingUpload(db, id, eventId) {
  return db
    .prepare(
      'SELECT id, r2_key, upload_state, status FROM photos WHERE upload_id = ? AND event_id = ?'
    )
    .bind(id, eventId)
    .first();
}

async function discard(reader) {
  try {
    await reader?.cancel();
  } catch {
    /* already consumed/closed */
  }
}

async function streamToR2(env, reader, initial, size, key, contentType) {
  const fixed = new FixedLengthStream(size);
  const abort = new AbortController();
  let i = 0;
  let received = 0;
  const source = new ReadableStream({
    async pull(controller) {
      try {
        const part =
          i < initial.length ? { done: false, value: initial[i++] } : await reader.read();
        if (part.done) {
          if (received !== size) throw new Error('Veličina uploada ne odgovara zaglavlju.');
          controller.close();
          return;
        }
        received += part.value.byteLength;
        if (received > size) throw new Error('Datoteka je veća od najavljene.');
        controller.enqueue(part.value);
      } catch (error) {
        controller.error(error);
        await discard(reader);
      }
    },
    cancel() {
      return discard(reader);
    },
  });
  const put = env.PHOTOS.put(key, fixed.readable, { httpMetadata: { contentType } }).catch(
    (error) => {
      abort.abort(error);
      throw error;
    }
  );
  const pipe = source.pipeTo(fixed.writable, { signal: abort.signal });
  const [stored, piped] = await Promise.allSettled([put, pipe]);
  if (
    stored.status !== 'fulfilled' ||
    piped.status !== 'fulfilled' ||
    stored.value?.size !== size
  ) {
    throw new Error('Datoteka nije ispravno spremljena u R2.');
  }
}

export async function uploadPhoto(request, env, slug, jsonResponse, allowMedia = false) {
  const db = env.online_uspomene_db;
  const fail = (error, status) => jsonResponse(request, { error }, status);
  const event = await currentEvent(db, slug);
  if (!event) return fail('Događaj nije pronađen.', 404);
  if (!isAvailable(event)) return fail('Događaj nije aktivan ili je galerija istekla.', 403);

  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  const kind = mediaKind(type);
  const settings = JSON.parse(event.options_json);
  if (
    (kind === 'photo' && settings.photos === false) ||
    (kind === 'video' && settings.video === false)
  )
    return fail('Organizator je isključio ovu vrstu objave.', 403);
  let challenge;
  try {
    challenge = readText(request, 'X-Challenge', 120);
  } catch {
    return fail('Neispravan izazov.', 400);
  }
  if (
    challenge &&
    (kind !== 'photo' || !settings.tasks || !settings.challenges?.includes(challenge))
  )
    return fail('Izazov nije dostupan.', 400);
  const limit = LIMITS[kind];
  if (!TYPES.has(type) || (!allowMedia && kind !== 'photo'))
    return fail(
      allowMedia
        ? 'Format datoteke nije podržan.'
        : 'Dozvoljene su JPG, PNG i WEBP fotografije. HEIC se konvertira prije uploada.',
      415
    );
  const header = request.headers.get('Content-Length');
  if (!header || !/^\d+$/.test(header)) return fail('Nedostaje veličina datoteke.', 411);
  const size = Number(header);
  if (!Number.isSafeInteger(size) || size < 12 || size > limit)
    return fail('Datoteka mora biti manja ili jednaka ' + limit / 1024 ** 2 + ' MB.', 413);
  const uploadId = request.headers.get('X-Upload-Id')?.toLowerCase() || '';
  const batchId = request.headers.get('X-Upload-Batch')?.toLowerCase() || '';
  if (!UUID.test(uploadId) || !UUID.test(batchId))
    return fail('Nedostaje ispravna oznaka uploada.', 400);
  let name, guest, message;
  try {
    name = readText(request, 'X-File-Name', 255, true);
    guest = readText(request, 'X-Guest-Name', 80, true);
    message = readText(request, 'X-Photo-Message', 300);
  } catch (error) {
    return fail(error.message, 400);
  }
  const previous = await existingUpload(db, uploadId, event.id);
  if (previous?.upload_state === 'ready')
    return jsonResponse(
      request,
      { id: previous.id, key: previous.r2_key, status: previous.status },
      200
    );
  if (previous) return fail('Datoteka se već obrađuje. Pokušajte kasnije.', 409);

  const reader = request.body?.getReader();
  if (!reader) return fail('Nedostaje datoteka.', 400);
  const initial = [];
  const prefix = new Uint8Array(kind === 'photo' ? 12 : Math.min(size, 4096));
  let filled = 0;
  let initialBytes = 0;
  try {
    while (filled < prefix.length) {
      const part = await reader.read();
      if (part.done) break;
      initial.push(part.value);
      initialBytes += part.value.byteLength;
      if (initialBytes > size) throw new Error('Neispravna veličina.');
      const count = Math.min(prefix.length - filled, part.value.byteLength);
      prefix.set(part.value.subarray(0, count), filled);
      filled += count;
    }
  } catch {
    await discard(reader);
    return fail('Neispravan sadržaj datoteke.', 400);
  }
  if (filled < prefix.length || !matchesFormat(prefix, type)) {
    await discard(reader);
    return fail('Sadržaj datoteke ne odgovara deklariranom formatu.', 415);
  }

  const key = `events/${event.id}/${FOLDERS[kind]}/${uploadId}${TYPES.get(type)}`;
  let reservation;
  try {
    // One conditional SQL write reserves bytes and a batch slot atomically.
    // Uploading and ready rows both count, preventing parallel requests overshooting quota.
    reservation = await db
      .prepare(
        `
      INSERT INTO photos (event_id,r2_key,original_name,content_type,file_size,guest_name,message,status,upload_state,upload_id,upload_batch_id,challenge)
      SELECT e.id,?,?,?,?,?,?,'pending','uploading',?,?,?
      FROM events e
      WHERE e.id = ? AND e.slug = ? AND (${AVAILABLE})
        AND COALESCE((SELECT SUM(p.file_size) FROM photos p WHERE p.event_id=e.id),0) + ? <= e.storage_limit_bytes
        AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.event_id=e.id AND (p.file_size IS NULL OR p.file_size <= 0))
        AND (SELECT COUNT(*) FROM photos p WHERE p.event_id=e.id AND p.upload_batch_id=?) < ?
      ON CONFLICT(upload_id) DO NOTHING
    `
      )
      .bind(
        key,
        name,
        type,
        size,
        guest,
        message,
        uploadId,
        batchId,
        challenge,
        event.id,
        slug,
        size,
        batchId,
        MAX_BATCH
      )
      .run();
  } catch (error) {
    await discard(reader);
    throw error;
  }
  if (!reservation.meta.changes) {
    await discard(reader);
    const repeated = await existingUpload(db, uploadId, event.id);
    if (repeated?.upload_state === 'ready')
      return jsonResponse(
        request,
        { id: repeated.id, key: repeated.r2_key, status: repeated.status },
        200
      );
    if (repeated) return fail('Datoteka se već obrađuje.', 409);
    const fresh = await currentEvent(db, slug);
    if (!fresh || !isAvailable(fresh))
      return fail('Događaj nije aktivan ili je galerija istekla.', 403);
    const usage = await db
      .prepare(
        `SELECT COALESCE(SUM(file_size),0) AS total,
      SUM(CASE WHEN file_size IS NULL OR file_size<=0 THEN 1 ELSE 0 END) AS unknown,
      SUM(CASE WHEN upload_batch_id=? THEN 1 ELSE 0 END) AS batch_count FROM photos WHERE event_id=?`
      )
      .bind(batchId, event.id)
      .first();
    if (Number(usage?.unknown) > 0)
      return fail('Nedostaju veličine postojećih datoteka. Kontaktirajte administratora.', 409);
    if (Number(usage?.batch_count) >= MAX_BATCH)
      return fail('Odjednom je dozvoljeno najviše 30 datoteka.', 413);
    if (Number(usage?.total) + size > fresh.storage_limit_bytes)
      return fail('Događaj je dosegao ograničenje prostora.', 413);
    return fail('Upload nije moguće rezervirati. Pokušajte ponovno.', 409);
  }

  const id = reservation.meta.last_row_id;
  try {
    await streamToR2(env, reader, initial, size, key, type);
    const committed = await db
      .prepare(
        `UPDATE photos SET upload_state='ready',status='approved'
      WHERE id=? AND upload_state='uploading' AND EXISTS (
        SELECT 1 FROM events WHERE id=? AND slug=? AND (${AVAILABLE})
      )`
      )
      .bind(id, event.id, slug)
      .run();
    if (!committed.meta.changes) throw new Error('Događaj više nije aktivan.');
    return jsonResponse(request, { id, key, status: 'approved' }, 201);
  } catch (error) {
    console.error('Upload failed', error);
    // Keep an uncertain/failed cleanup row reserved rather than expose it or free its quota.
    // If the final DB update actually committed but its response failed, do not delete the file.
    try {
      const row = await existingUpload(db, uploadId, event.id);
      if (row?.upload_state === 'ready')
        return jsonResponse(request, { id: row.id, key: row.r2_key, status: row.status }, 200);
      await env.PHOTOS.delete(key);
      await db.prepare("DELETE FROM photos WHERE id=? AND upload_state='uploading'").bind(id).run();
    } catch (cleanupError) {
      console.error('Upload cleanup requires review', cleanupError);
    }
    await discard(reader);
    return fail('Datoteka nije uspješno spremljena. Pokušajte ponovno.', 500);
  }
}
