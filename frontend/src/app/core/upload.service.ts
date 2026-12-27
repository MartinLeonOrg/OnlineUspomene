import { Injectable } from '@angular/core';
import { environment } from '../../environments/environment';

export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const supportedTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);
const supportedExtensions = /\.(jpe?g|png|webp|heic|heif)$/i;

export function validateSelection(file: File): string | null {
  if (!file.size || file.size > MAX_FILE_BYTES)
    return 'Fotografija mora biti manja ili jednaka 25 MB.';
  if (!supportedTypes.has(file.type.toLowerCase()) && !supportedExtensions.test(file.name))
    return 'Dozvoljeni su JPG, PNG, WEBP i HEIC.';
  return null;
}

@Injectable({ providedIn: 'root' })
export class UploadService {
  async normalize(file: File): Promise<File> {
    const error = validateSelection(file);
    if (error) throw new Error(error);
    if (
      /\.(heic|heif)$/i.test(file.name) ||
      ['image/heic', 'image/heif'].includes(file.type.toLowerCase())
    ) {
      const { default: heic2any } = await import('heic2any');
      const result = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.88 });
      const blob = Array.isArray(result) ? result[0] : result;
      return new File([blob], file.name.replace(/\.(heic|heif)$/i, '.jpg'), { type: 'image/jpeg' });
    }
    const ext = file.name.split('.').pop()?.toLowerCase();
    const type = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())
      ? file.type.toLowerCase()
      : ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'png'
          ? 'image/png'
          : ext === 'webp'
            ? 'image/webp'
            : '';
    if (!type) throw new Error('Nepodržan format fotografije.');
    return file.type === type ? file : new File([file], file.name, { type });
  }

  async upload(
    slug: string,
    original: File,
    guestName: string,
    message: string,
    uploadId: string,
    batchId: string,
    progress: (value: number) => void
  ): Promise<void> {
    const file = await this.normalize(original);
    if (!file.size || file.size > MAX_FILE_BYTES)
      throw new Error('Fotografija nakon konverzije premašuje 25 MB.');
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) progress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          progress(100);
          resolve();
          return;
        }
        let error = 'Upload nije uspio (' + xhr.status + ').';
        try {
          const data = JSON.parse(xhr.responseText);
          if (typeof data.error === 'string') error = data.error;
        } catch {
          /* use fallback */
        }
        reject(new Error(error));
      };
      xhr.onerror = () => reject(new Error('Nije moguće povezati se s poslužiteljem.'));
      xhr.onabort = () => reject(new Error('Upload je prekinut.'));
      xhr.ontimeout = () => reject(new Error('Upload je istekao.'));
      xhr.open('POST', environment.workerUrl + '/events/' + encodeURIComponent(slug) + '/upload');
      xhr.timeout = 180000;
      xhr.setRequestHeader('Content-Type', file.type);
      xhr.setRequestHeader('X-Upload-Id', uploadId);
      xhr.setRequestHeader('X-Upload-Batch', batchId);
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
      xhr.setRequestHeader('X-Guest-Name', encodeURIComponent(guestName));
      xhr.setRequestHeader('X-Photo-Message', encodeURIComponent(message.trim()));
      xhr.send(file);
    });
  }
}
