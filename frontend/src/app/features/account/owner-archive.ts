import { Zip, ZipPassThrough } from 'fflate';

export interface ArchiveItem {
  id: number;
  mime: string;
  bytes: number | null;
}
const types: Record<string, string> = {
  'image/png': 'png',
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
};
const limit = 128 * 1024 ** 2;
export function splitArchive(items: ArchiveItem[]) {
  const groups: ArchiveItem[][] = [];
  let size = 0;
  for (const item of items) {
    const bytes = item.bytes && item.bytes > 0 ? item.bytes : limit;
    if (!groups.length || size + bytes > limit || groups[groups.length - 1].length >= 150) {
      groups.push([]);
      size = 0;
    }
    groups[groups.length - 1].push(item);
    size += bytes;
  }
  return groups;
}
export async function makeZip(
  items: ArchiveItem[],
  fetchFile: (id: number) => Promise<Response>,
  progress: (index: number) => void
) {
  const parts: Blob[] = [];
  let failure: Error | null = null;
  const zip = new Zip((err, part) => {
    if (err) failure = err;
    else parts.push(new Blob([new Uint8Array(part)]));
  });
  let total = 0;
  try {
    for (const [index, item] of items.entries()) {
      progress(index + 1);
      const response = await fetchFile(item.id);
      if (!response.ok || !response.body)
        throw new Error('Datoteka nije dostupna. Osvježite popis i pokušajte ponovno.');
      const file = new ZipPassThrough(
        'uspomena-' + item.id + '.' + (types[item.mime?.split(';')[0]] || 'bin')
      );
      zip.add(file);
      const reader = response.body.getReader();
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        received += value.byteLength;
        if (total > limit) {
          await reader.cancel();
          throw new Error('Datoteka je prevelika za ovaj ZIP.');
        }
        file.push(value);
        if (failure) throw failure;
      }
      if (!received || (item.bytes && received !== item.bytes))
        throw new Error('Datoteka nije preuzeta do kraja. Pokušajte ponovno.');
      file.push(new Uint8Array(), true);
    }
    zip.end();
    if (failure) throw failure;
    return new Blob(parts, { type: 'application/zip' });
  } catch (error) {
    zip.terminate();
    throw error;
  }
}
