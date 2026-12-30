import { Injectable } from '@angular/core';
import type { MediaKind } from './models';
import { environment } from '../../environments/environment';

export const MAX_FILES = 30;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const supportedTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);
const supportedExtensions = /\.(jpe?g|png|webp|heic|heif)$/i;

const mediaTypes = {
  video: ['video/mp4', 'video/quicktime', 'video/webm'],
  audio: ['audio/webm', 'audio/mp4', 'audio/ogg'],
};
const videoExtensions: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  webm: 'video/webm',
};
const audioExtensions: Record<string, string> = {
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
};

export const MEDIA_LIMITS = {
  photo: MAX_FILE_BYTES,
  video: 90 * 1024 * 1024,
  audio: 10 * 1024 * 1024,
};
export const MEDIA_ACCEPT = {
  photo: 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif',
  video:
    'video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v,.mkv,video/x-m4v,video/x-matroska',
  audio: 'audio/webm,audio/mp4,audio/ogg,.webm,.m4a,.mp4,.ogg,.oga',
};
export function needsConversion(file: File) {
  return /\.mkv$/i.test(file.name) || file.type === 'video/x-matroska';
}
function normalizedMediaType(file: File, kind: 'video' | 'audio') {
  const type = file.type.split(';')[0].toLowerCase();
  if (kind === 'video' && type === 'video/x-m4v') return 'video/mp4';
  if (mediaTypes[kind].includes(type)) return type;
  if (type && type !== 'application/octet-stream') return '';
  const extensions = kind === 'video' ? videoExtensions : audioExtensions;
  return extensions[file.name.split('.').pop()?.toLowerCase() || ''] || '';
}

export function validateSelection(
  file: File,
  kind: MediaKind = 'photo',
  allowVideoEditing = false
): string | null {
  if (kind !== 'photo') {
    if (!file.size || (file.size > MEDIA_LIMITS[kind] && !(allowVideoEditing && kind === 'video')))
      return 'Datoteka mora biti manja ili jednaka ' + MEDIA_LIMITS[kind] / 1024 ** 2 + ' MB.';
    if (kind === 'video' && needsConversion(file))
      return allowVideoEditing ? null : 'Prvo pretvorite MKV video.';
    if (!normalizedMediaType(file, kind)) return 'Format datoteke nije podržan.';
    return null;
  }
  if (!file.size || file.size > MAX_FILE_BYTES)
    return 'Fotografija mora biti manja ili jednaka 25 MB.';
  if (!supportedTypes.has(file.type.toLowerCase()) && !supportedExtensions.test(file.name))
    return 'Dozvoljeni su JPG, PNG, WEBP i HEIC.';
  return null;
}

@Injectable({ providedIn: 'root' })
export class UploadService {
  async normalize(file: File, kind: MediaKind = 'photo'): Promise<File> {
    const error = validateSelection(file, kind);
    if (error) throw new Error(error);
    if (kind !== 'photo') {
      const type = normalizedMediaType(file, kind);
      return file.type === type ? file : new File([file], file.name, { type });
    }
    if (
      /\.(heic|heif)$/i.test(file.name) ||
      ['image/heic', 'image/heif'].includes(file.type.toLowerCase())
    ) {
      const { default: heic2any } = await import('heic2any');
      const result = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.96 });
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
    progress: (value: number) => void,
    kind: MediaKind = 'photo',
    challenge = ''
  ): Promise<void> {
    const file = await this.normalize(original, kind);
    if (!file.size || file.size > MEDIA_LIMITS[kind])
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
      xhr.open(
        'POST',
        environment.workerUrl +
          '/events/' +
          encodeURIComponent(slug) +
          (kind === 'photo' ? '/upload' : '/media/upload')
      );
      xhr.timeout = kind === 'video' ? 600000 : 180000;
      xhr.setRequestHeader('Content-Type', file.type);
      xhr.setRequestHeader('X-Upload-Id', uploadId);
      xhr.setRequestHeader('X-Upload-Batch', batchId);
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
      xhr.setRequestHeader('X-Guest-Name', encodeURIComponent(guestName));
      xhr.setRequestHeader('X-Photo-Message', encodeURIComponent(message.trim()));
      if (challenge) xhr.setRequestHeader('X-Challenge', encodeURIComponent(challenge));
      xhr.send(file);
    });
  }
}
