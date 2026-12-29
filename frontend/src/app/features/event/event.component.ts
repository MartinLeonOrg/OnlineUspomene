import { Component, NgZone, OnDestroy, OnInit, inject } from '@angular/core';
import { NgStyle } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { Photo, MediaKind, mediaKind } from '../../core/models';
import {
  UploadService,
  validateSelection,
  MAX_FILES,
  MEDIA_ACCEPT,
  MEDIA_LIMITS,
} from '../../core/upload.service';
import { environment } from '../../../environments/environment';

type GuestView = 'home' | 'upload' | 'gallery' | 'lightbox';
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
  standalone: true,
  imports: [NgStyle],
  templateUrl: './event.component.html',
  styleUrl: './event.component.scss',
})
export class EventComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ApiService);
  private readonly uploads = inject(UploadService);
  private readonly zone = inject(NgZone);
  private subscription?: Subscription;
  private generation = 0;
  readonly MAX = MAX_FILES;
  readonly mediaKind = mediaKind;
  readonly accept = MEDIA_ACCEPT;
  readonly filters: { kind: 'all' | MediaKind; label: string }[] = [
    { kind: 'all', label: 'Sve' },
    { kind: 'photo', label: 'Fotografije' },
    { kind: 'video', label: 'Video' },
    { kind: 'audio', label: 'Glasovne poruke' },
  ];
  uploadKind: MediaKind = 'photo';
  galleryFilter: 'all' | MediaKind = 'all';
  recording = false;
  requestingMic = false;
  recordingSeconds = 0;
  recordingError = '';
  audioPreview = '';
  private voiceAttempt = 0;
  private recorder?: MediaRecorder;
  private micStream?: MediaStream;
  private voiceTimer?: ReturnType<typeof setInterval>;

  get uploadTitle() {
    return { photo: 'Dodaj fotografije', video: 'Dodaj video', audio: 'Glasovna poruka' }[
      this.uploadKind
    ];
  }
  get uploadHint() {
    return {
      photo: 'JPG, PNG, WEBP, HEIC · 25 MB po fotografiji',
      video: 'MP4, MOV, WEBM · 75 MB po videu',
      audio: 'WEBM, M4A, OGG · do 10 MB',
    }[this.uploadKind];
  }
  get filteredPhotos() {
    return this.galleryFilter === 'all'
      ? this.photos
      : this.photos.filter((item) => mediaKind(item) === this.galleryFilter);
  }
  get recordingTime() {
    return (
      Math.floor(this.recordingSeconds / 60) +
      ':' +
      String(this.recordingSeconds % 60).padStart(2, '0')
    );
  }
  selectUpload(kind: MediaKind) {
    if (this.isUploading) return;
    this.resetUpload();
    this.uploadKind = kind;
    this.view = 'upload';
  }

  private releaseMic() {
    clearInterval(this.voiceTimer);
    this.voiceTimer = undefined;
    this.micStream?.getTracks().forEach((track) => track.stop());
    this.micStream = undefined;
  }

  private clearVoice() {
    this.voiceAttempt++;
    if (this.recorder) {
      this.recorder.ondataavailable = null;
      this.recorder.onstop = null;
      this.recorder.onerror = null;
      if (this.recorder.state !== 'inactive') this.recorder.stop();
    }
    this.recorder = undefined;
    this.releaseMic();
    this.recording = false;
    this.requestingMic = false;
    this.recordingSeconds = 0;
    this.recordingError = '';
    if (this.audioPreview) URL.revokeObjectURL(this.audioPreview);
    this.audioPreview = '';
  }

  async startRecording() {
    if (this.isUploading || this.recording || this.requestingMic) return;
    this.resetUpload();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      this.recordingError = 'Snimanje nije podržano u ovom pregledniku. Odaberite zvučnu datoteku.';
      return;
    }
    const attempt = this.voiceAttempt;
    this.requestingMic = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (attempt !== this.voiceAttempt || this.view !== 'upload' || this.uploadKind !== 'audio') {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.micStream = stream;
      const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((type) =>
        MediaRecorder.isTypeSupported(type)
      );
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      this.recorder = recorder;
      const chunks: Blob[] = [];
      let bytes = 0;
      let oversized = false;
      recorder.ondataavailable = (event) => {
        if (attempt !== this.voiceAttempt || !event.data.size) return;
        bytes += event.data.size;
        if (bytes > MEDIA_LIMITS.audio) {
          oversized = true;
          this.stopRecording();
          return;
        }
        chunks.push(event.data);
      };
      recorder.onerror = () =>
        this.zone.run(() => {
          if (attempt !== this.voiceAttempt) return;
          this.clearVoice();
          this.recordingError = 'Snimanje nije uspjelo. Pokušajte ponovno.';
        });
      recorder.onstop = () =>
        this.zone.run(() => {
          if (attempt !== this.voiceAttempt) return;
          this.releaseMic();
          this.recorder = undefined;
          this.recording = false;
          this.requestingMic = false;
          if (oversized || !bytes) {
            this.recordingError = oversized
              ? 'Snimka je veća od 10 MB.'
              : 'Snimka je prazna. Pokušajte ponovno.';
            return;
          }
          const type = (recorder.mimeType || chunks[0]?.type || '').split(';')[0];
          const ext = type === 'audio/mp4' ? 'm4a' : type === 'audio/ogg' ? 'ogg' : 'webm';
          const file = new File(chunks, 'glasovna-poruka.' + ext, { type });
          this.setFiles([file]);
        });
      recorder.start(1000);
      this.recording = true;
      const started = Date.now();
      this.voiceTimer = setInterval(() => {
        this.recordingSeconds = Math.min(120, Math.floor((Date.now() - started) / 1000));
        if (this.recordingSeconds >= 120) this.stopRecording();
      }, 200);
    } catch {
      if (attempt === this.voiceAttempt) {
        this.clearVoice();
        this.recordingError =
          'Mikrofon nije dostupan. Dopustite pristup ili odaberite zvučnu datoteku.';
      }
    } finally {
      if (attempt === this.voiceAttempt) this.requestingMic = false;
    }
  }

  stopRecording() {
    if (this.recorder?.state === 'recording') {
      this.recorder.stop();
      clearInterval(this.voiceTimer);
    }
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
    this.clearVoice();
    this.subscription?.unsubscribe();
    this.generation++;
  }

  private async initialize(slug: string, demo: boolean) {
    this.clearVoice();
    this.uploadKind = 'photo';
    this.galleryFilter = 'all';
    const gen = ++this.generation;
    this.eventSlug = slug;
    this.view = 'home';
    this.files = [];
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

  setView(view: GuestView) {
    if (this.isUploading) return;
    if (this.view === 'upload' && view !== 'upload') this.clearVoice();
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
          ? [...photos].sort((a, b) => Date.parse(b.uploaded) - Date.parse(a.uploaded))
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
    if (!files || this.isUploading || this.recording || this.requestingMic) return;
    this.clearVoice();
    this.setFiles(Array.from(files));
  }

  private setFiles(selected: File[]) {
    const errors = selected.map((file) => validateSelection(file, this.uploadKind));
    const valid = selected.filter((_, i) => !errors[i]);
    const max = this.uploadKind === 'audio' ? 1 : this.MAX;
    this.files = valid.slice(0, max);
    this.selectionError = [
      selected.length > max ? 'Odjednom je dozvoljeno najviše ' + max + ' datoteka.' : '',
      ...new Set(errors.filter(Boolean)),
    ]
      .filter(Boolean)
      .join(' ');
    if (this.audioPreview) URL.revokeObjectURL(this.audioPreview);
    this.audioPreview =
      this.uploadKind === 'audio' && this.files[0] ? URL.createObjectURL(this.files[0]) : '';
    this.batchId = crypto.randomUUID();
    this.uploadIds = this.files.map(() => crypto.randomUUID());
    this.progress = {};
    this.done = false;
    this.uploadError = '';
    this.fileErrors = {};
    this.successful = 0;
  }

  handleDrop(event: DragEvent) {
    event.preventDefault();
    this.drag = false;
    this.handleFiles(event.dataTransfer?.files || null);
  }

  resetUpload(goHome = false) {
    if (this.isUploading) return;
    this.clearVoice();
    this.files = [];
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
    if (!this.files.length || !this.guestName || this.isUploading) return;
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
      this.message = '';
      this.clearVoice();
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
