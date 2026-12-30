import { Zip, ZipPassThrough } from 'fflate';
import { Photo } from '../../core/models';
import { environment } from '../../../environments/environment';
export async function album(slug: string, photos: Photo[], progress: (n: number) => void) {
  const parts: BlobPart[] = [];
  let failure: Error | null = null;
  const zip = new Zip((err, part) => {
    if (err) failure = err;
    else parts.push(new Blob([new Uint8Array(part)]));
  });
  for (const [i, p] of photos.entries()) {
    progress(i + 1);
    const res = await fetch(
      environment.workerUrl + '/events/' + encodeURIComponent(slug) + '/original/' + p.id
    );
    if (!res.ok || !res.body) throw new Error();
    const entry = new ZipPassThrough(
      'uspomena-' +
        p.id +
        '.' +
        (p.contentType === 'image/png' ? 'png' : p.contentType === 'image/webp' ? 'webp' : 'jpg')
    );
    zip.add(entry);
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      entry.push(value);
      if (failure) throw failure;
    }
    entry.push(new Uint8Array(), true);
  }
  zip.end();
  if (failure) throw failure;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(parts, { type: 'application/zip' }));
  a.download = 'uspomene-' + slug + '-' + photos[0].id + '.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
