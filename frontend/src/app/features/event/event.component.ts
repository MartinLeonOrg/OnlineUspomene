import { VideoEditorComponent } from './video-editor.component';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { NgStyle } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { Photo, mediaKind } from '../../core/models';
import {
  UploadService,
  validateSelection,
  MAX_FILES,
  needsConversion,
  MEDIA_LIMITS,
  MEDIA_ACCEPT,
} from '../../core/upload.service';
import { environment } from '../../../environments/environment';
import { CameraCaptureComponent, CaptureKind } from './camera-capture.component';

type GuestView = 'home' | 'upload' | 'gallery';
const PALETTE = {
  pearl: 'var(--bg)',
  green: 'var(--accent-dark)',
  gold: 'var(--gold)',
  white: '#FFFFFF',
  greenDisabled: '#61786a',
  goldLight: 'rgba(118, 145, 123, 0.3)',
};

@Component({
  selector: 'app-event',
  host: {
    '(window:beforeunload)': 'guardRecording($event)',
    '(keydown)': 'lightbox && navigate($event)',
  },
  standalone: true,
  imports: [NgStyle, CameraCaptureComponent, VideoEditorComponent],
  templateUrl: './event.component.html',
  styleUrl: './event.component.scss',
})
export class EventComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ApiService);
  private readonly uploads = inject(UploadService);
  private subscription?: Subscription;
  private generation = 0;
  readonly MAX = MAX_FILES;
  readonly mediaKind = mediaKind;
  readonly accept = MEDIA_ACCEPT;
  readonly filters: { kind: 'all' | CaptureKind; label: string }[] = [
    { kind: 'all', label: 'Sve' },
    { kind: 'photo', label: 'Fotografije' },
    { kind: 'video', label: 'Video' },
  ];
  uploadKind: CaptureKind = 'photo';
  galleryFilter: 'all' | CaptureKind = 'all';
  cameraActive = false;
  mediaPreview = '';

  get uploadTitle() {
    return this.uploadKind === 'photo' ? 'Dodaj fotografije' : 'Dodaj video';
  }
  get uploadHint() {
    return this.uploadKind === 'photo'
      ? 'JPG, PNG, WEBP, HEIC · 25 MB po fotografiji'
      : 'MP4, MOV, M4V, WebM · 90 MB po videu · MKV uz pretvorbu';
  }
  get filteredPhotos() {
    return this.galleryFilter === 'all'
      ? this.photos
      : this.photos.filter((item) => mediaKind(item) === this.galleryFilter);
  }
  selectUpload(kind: CaptureKind) {
    if (this.isUploading) return;
    this.resetUpload();
    this.uploadKind = kind;
    this.view = 'upload';
  }

  previewIndex = -1;
  togglePreview(i: number) {
    const show = this.previewIndex !== i;
    this.clearPreview();
    if (show) {
      this.mediaPreview = URL.createObjectURL(this.files[i]);
      this.previewIndex = i;
    }
  }
  private clearPreview() {
    this.previewIndex = -1;
    if (this.mediaPreview) URL.revokeObjectURL(this.mediaPreview);
    this.mediaPreview = '';
  }

  get photoFull() {
    return this.uploadKind === 'photo' && this.files.length >= this.MAX;
  }
  private capturedPhotos = new Set<File>();
  thumbs = new Map<File, string>();
  private clearPhotos() {
    this.thumbs.forEach((url) => URL.revokeObjectURL(url));
    this.thumbs.clear();
    this.capturedPhotos.clear();
  }
  handleCaptured(file: File) {
    if (this.isUploading) return;
    this.setFiles([file]);
    if (this.uploadKind === 'photo' && this.files.includes(file)) this.capturedPhotos.add(file);
    this.recorded = this.uploadKind === 'video';
  }

  private uploadIds: string[] = [];
  private batchId = '';
  selectionError = '';
  fileErrors: Record<number, string> = {};
  readonly PALETTE = PALETTE;

  eventSlug = '';
  displayNames = '';
  displayDate = '';
  eventIsActive = false;
  eventLoading = true;
  eventError = '';
  view: GuestView = 'home';
  files: File[] = [];
  originals: File[] = [];
  editorIndex = -1;
  get editorOpen() {
    return this.editorIndex >= 0 || this.editing;
  }
  editing = false;
  recorded = false;
  get blocked() {
    return (
      this.editorOpen ||
      this.isUploading ||
      this.cameraActive ||
      !this.files.length ||
      (this.uploadKind === 'video' &&
        this.files.some((f) => needsConversion(f) || f.size > MEDIA_LIMITS.video))
    );
  }
  guardRecording(event: Event) {
    if ((this.recorded || this.capturedPhotos.size) && !this.done) event.preventDefault();
  }
  get totalMB() {
    return (this.files.reduce((sum, file) => sum + file.size, 0) / 1024 ** 2).toFixed(1);
  }
  removeFile(i: number) {
    if (this.editorOpen || this.isUploading || this.recorded || this.progressCount) return;
    const file = this.files[i];
    const url = this.thumbs.get(file);
    if (url) URL.revokeObjectURL(url);
    this.thumbs.delete(file);
    this.capturedPhotos.delete(file);
    this.selectionError = '';
    this.files.splice(i, 1);
    this.originals.splice(i, 1);
    this.uploadIds.splice(i, 1);
    this.clearPreview();
    if (
      this.files.length === 1 &&
      (this.uploadKind === 'video' || this.files[0].type.startsWith('image/'))
    )
      this.mediaPreview = URL.createObjectURL(this.files[0]);
  }
  replaceVideo(i: number, file: File) {
    this.files[i] = file;
    if (this.previewIndex === i) this.clearPreview();
    this.uploadIds[i] = crypto.randomUUID();
    delete this.progress[i];
    delete this.fileErrors[i];
    this.uploadError = '';
    if (this.files.length === 1) {
      this.clearPreview();
      this.mediaPreview = URL.createObjectURL(file);
    }
  }
  progress: Record<number, number> = {};
  done = false;
  photos: Photo[] = [];
  lightbox: Photo | null = null;
  drag = false;
  loadingGallery = false;
  galleryError = '';
  guestName = '';
  guestNameInput = '';
  showGuestModal = false;
  message = '';
  isUploading = false;
  uploadError = '';
  successful = 0;

  get progressCount() {
    return Object.keys(this.progress).length;
  }
  get totalProgress() {
    return this.files.length
      ? Math.round(
          Object.values(this.progress).reduce((a, b) => a + Math.max(0, b), 0) / this.files.length
        )
      : 0;
  }

  ngOnInit() {
    this.subscription = this.route.paramMap.subscribe((params) => {
      const demo = this.route.snapshot.data['demo'] === true;
      void this.initialize(demo ? 'demo' : params.get('slug') || '', demo);
    });
  }
  ngOnDestroy() {
    this.clearPreview();
    this.clearPhotos();
    this.subscription?.unsubscribe();
    this.generation++;
  }

  private async initialize(slug: string, demo: boolean) {
    this.clearPreview();
    this.cameraActive = false;
    this.uploadKind = 'photo';
    this.galleryFilter = 'all';
    const gen = ++this.generation;
    this.eventSlug = slug;
    this.view = 'home';
    this.clearPhotos();
    this.files = [];
    this.originals = [];
    this.recorded = false;
    this.editing = false;
    this.editorIndex = -1;
    this.progress = {};
    this.photos = [];
    this.lightbox = null;
    this.done = false;
    this.message = '';
    this.uploadError = '';
    this.selectionError = '';
    this.fileErrors = {};
    this.uploadIds = [];
    this.batchId = '';
    this.isUploading = false;
    this.successful = 0;
    this.eventLoading = true;
    this.eventError = '';
    this.eventIsActive = false;
    this.guestName = '';
    this.guestNameInput = '';
    this.showGuestModal = false;
    this.galleryError = '';
    this.loadingGallery = false;
    this.displayNames = '';
    this.displayDate = '';
    try {
      const name = localStorage.getItem('guest-name-' + slug) || '';
      this.guestName = name;
      this.guestNameInput = name;
    } catch {
      /* local storage might be restricted */
    }
    this.showGuestModal = !this.guestName;

    try {
      const event = await this.api.getEvent(slug);
      if (gen !== this.generation) return;
      this.displayNames = demo ? environment.demoNames : event.name;
      this.displayDate = demo ? environment.demoDate : event.eventDate || '';
      this.eventIsActive = event.active;
    } catch {
      if (gen === this.generation)
        this.eventError = 'Ova stranica ne postoji ili više nije dostupna.';
    } finally {
      if (gen === this.generation) this.eventLoading = false;
    }
  }

  saveGuestName() {
    const name = this.guestNameInput.trim();
    if (!name) return;
    try {
      localStorage.setItem('guest-name-' + this.eventSlug, name);
    } catch {
      /* use memory */
    }
    this.guestName = name;
    this.showGuestModal = false;
  }

  private readonly dateFormat = new Intl.DateTimeFormat('hr-HR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  private swipe?: { x: number; y: number };
  private uploadDate(value: string) {
    // SQLite datetime('now') returns UTC without an explicit timezone.
    const normalized = value?.trim().replace(' ', 'T') || '';
    return Date.parse(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(normalized)
        ? normalized + 'Z'
        : normalized
    );
  }
  uploadedAt(photo: Photo) {
    const date = this.uploadDate(photo.uploaded);
    return Number.isFinite(date) ? this.dateFormat.format(date) : 'Vrijeme nije dostupno';
  }
  get position() {
    return this.filteredPhotos.findIndex((item) => item.id === this.lightbox?.id);
  }
  openViewer(photo: Photo, dialog: HTMLDialogElement) {
    this.lightbox = photo;
    this.swipe = undefined;
    dialog.showModal();
  }
  move(step: number) {
    const items = this.filteredPhotos;
    if (items.length > 1)
      this.lightbox = items[(this.position + step + items.length) % items.length];
  }
  navigate(event: KeyboardEvent) {
    if (event.target instanceof HTMLVideoElement || event.altKey || event.ctrlKey || event.metaKey)
      return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      this.move(event.key === 'ArrowLeft' ? -1 : 1);
    }
  }
  beginSwipe(event: TouchEvent) {
    const t = event.touches[0];
    this.swipe =
      event.touches.length === 1 &&
      !(event.target instanceof HTMLVideoElement) &&
      (window.visualViewport?.scale ?? 1) <= 1.01
        ? { x: t.clientX, y: t.clientY }
        : undefined;
  }
  endSwipe(event: TouchEvent) {
    const start = this.swipe;
    this.swipe = undefined;
    if (!start || event.touches.length || !event.changedTouches.length) return;
    const t = event.changedTouches[0],
      dx = t.clientX - start.x,
      dy = t.clientY - start.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) this.move(dx < 0 ? 1 : -1);
  }

  setView(view: GuestView) {
    if (this.isUploading) return;
    if (this.view === 'upload' && view !== 'upload') {
      this.clearPreview();
      this.cameraActive = false;
    }
    this.view = view;
    if (view === 'gallery') void this.loadPhotos();
  }

  async loadPhotos() {
    const gen = this.generation;
    this.loadingGallery = true;
    this.galleryError = '';
    try {
      const photos = await this.api.getPhotos(this.eventSlug);
      if (gen === this.generation)
        this.photos = Array.isArray(photos)
          ? photos
              .filter((item) => mediaKind(item) !== 'audio')
              .sort(
                (a, b) =>
                  (this.uploadDate(b.uploaded) || 0) - (this.uploadDate(a.uploaded) || 0) ||
                  b.id - a.id
              )
          : [];
    } catch (error) {
      if (gen === this.generation)
        this.galleryError =
          error instanceof Error ? error.message : 'Galeriju nije moguće učitati.';
    } finally {
      if (gen === this.generation) this.loadingGallery = false;
    }
  }

  handleFiles(files: FileList | null) {
    if (!files?.length || this.editorOpen || this.recorded || this.isUploading || this.cameraActive)
      return;
    this.setFiles(Array.from(files));
  }

  private setFiles(selected: File[]) {
    const errors = selected.map((file) => validateSelection(file, this.uploadKind, true));
    const valid = selected.filter((_, i) => !errors[i]);
    const append = this.uploadKind === 'photo';
    const space = this.MAX - (append ? this.files.length : 0);
    const accepted = valid.slice(0, space);
    this.selectionError = [
      valid.length > space
        ? 'Za slanje možete odabrati do ' +
          this.MAX +
          ' datoteka. Preskočeno: ' +
          (valid.length - space) +
          '.'
        : '',
      ...new Set(errors.filter(Boolean)),
    ]
      .filter(Boolean)
      .join(' ');
    if (!accepted.length) return;
    if (append) {
      if (!this.files.length) this.batchId = crypto.randomUUID();
      for (const file of accepted) {
        this.files.push(file);
        this.originals.push(file);
        this.uploadIds.push(crypto.randomUUID());
        if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
          this.thumbs.set(file, URL.createObjectURL(file));
      }
    } else {
      this.files = accepted;
      this.originals = [...accepted];
      this.batchId = crypto.randomUUID();
      this.uploadIds = this.files.map(() => crypto.randomUUID());
      this.progress = {};
      this.fileErrors = {};
      this.successful = 0;
      this.uploadError = '';
    }
    this.clearPreview();
    if (
      this.files.length === 1 &&
      (this.uploadKind === 'video' ||
        ['image/jpeg', 'image/png', 'image/webp'].includes(this.files[0].type))
    ) {
      this.mediaPreview = URL.createObjectURL(this.files[0]);
    }
    this.done = false;
  }

  handleDrop(event: DragEvent) {
    event.preventDefault();
    this.drag = false;
    this.handleFiles(event.dataTransfer?.files || null);
  }

  resetUpload(goHome = false) {
    if (
      this.editorOpen ||
      (this.capturedPhotos.size > 0 &&
        !this.done &&
        !confirm('Odbaciti fotografije koje još nisu poslane?')) ||
      (this.recorded &&
        !this.done &&
        !confirm('Odbaciti snimku? Ako je želite zadržati, prvo spremite original.'))
    )
      return;
    if (this.isUploading) return;
    this.clearPreview();
    this.cameraActive = false;
    this.clearPhotos();
    this.files = [];
    this.originals = [];
    this.recorded = false;
    this.editing = false;
    this.editorIndex = -1;
    this.progress = {};
    this.done = false;
    this.message = '';
    this.uploadError = '';
    this.selectionError = '';
    this.fileErrors = {};
    this.uploadIds = [];
    this.batchId = '';
    this.successful = 0;
    if (goHome) this.view = 'home';
  }

  async uploadAll() {
    if (this.blocked || !this.guestName) return;
    const gen = this.generation,
      slug = this.eventSlug;
    const guest = this.guestName,
      note = this.message,
      kind = this.uploadKind;
    const targets = this.files
      .map((file, i) => ({ file, i }))
      .filter(({ i }) => this.progress[i] !== 100);
    this.isUploading = true;
    this.done = false;
    this.uploadError = '';
    this.fileErrors = {};
    for (const { i } of targets) this.progress[i] = 0;
    // Limit concurrency to avoid memory spikes during HEIC decoding on phones.
    let cursor = 0;
    const worker = async () => {
      while (cursor < targets.length && gen === this.generation) {
        const { file, i } = targets[cursor++];
        try {
          await this.uploads.upload(
            slug,
            file,
            guest,
            note,
            this.uploadIds[i],
            this.batchId,
            (value) => {
              if (gen === this.generation) this.progress = { ...this.progress, [i]: value };
            },
            kind
          );
        } catch (error) {
          console.error('Upload error:', error);
          if (gen === this.generation) {
            this.progress = { ...this.progress, [i]: -1 };
            this.fileErrors = {
              ...this.fileErrors,
              [i]: error instanceof Error ? error.message : 'Upload nije uspio.',
            };
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(2, targets.length) }, () => worker()));
    if (gen !== this.generation) return;
    this.isUploading = false;
    this.successful = Object.values(this.progress).filter((v) => v === 100).length;
    this.done = this.successful === this.files.length;
    if (this.done) {
      this.clearPhotos();
      this.message = '';
      this.clearPreview();
    } else
      this.uploadError =
        'Uspješno poslano: ' +
        this.successful +
        ' od ' +
        this.files.length +
        '. ' +
        (Object.values(this.fileErrors)[0] || 'Pokušajte ponovno poslati neuspjele datoteke.');
  }

  btnStyle(type = 'primary', disabled = false): Record<string, string> {
    const base: Record<string, string> = {
      width: '340px',
      'max-width': '100%',
      padding: '16px 24px',
      'border-radius': '12px',
      'font-size': '15px',
      'font-weight': '600',
      'letter-spacing': '0.01em',
      'font-family': 'var(--sans)',
      cursor: disabled ? 'not-allowed' : 'pointer',
      border: 'none',
      transition: 'all 0.2s',
      display: 'flex',
      'align-items': 'center',
      'justify-content': 'center',
      opacity: disabled ? '0.5' : '1',
    };
    return type === 'primary'
      ? {
          ...base,
          background: disabled ? PALETTE.greenDisabled : 'var(--accent)',
          color: '#fff',
          'box-shadow': disabled ? 'none' : '0 6px 16px rgba(38, 60, 50, 0.12)',
        }
      : {
          ...base,
          background: 'var(--card)',
          color: PALETTE.green,
          border: '1px solid var(--border)',
        };
  }

  guestButtonStyle() {
    return {
      ...this.btnStyle('primary', !this.guestNameInput.trim()),
      width: '100%',
    };
  }
  backBtn() {
    return {
      background: 'none',
      border: 'none',
      color: PALETTE.green,
      'font-size': '14px',
      'font-weight': '600',
      'letter-spacing': '0.01em',
      cursor: 'pointer',
      padding: '0 0 24px',
      'font-family': 'inherit',
    };
  }
}
