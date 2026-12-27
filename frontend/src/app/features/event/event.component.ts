import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { NgStyle } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { Photo } from '../../core/models';
import { UploadService, validateSelection, MAX_FILES } from '../../core/upload.service';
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
  private subscription?: Subscription;
  private generation = 0;
  readonly MAX = MAX_FILES;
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
    this.subscription?.unsubscribe();
    this.generation++;
  }

  private async initialize(slug: string, demo: boolean) {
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
    if (!files || this.isUploading) return;
    const selected = Array.from(files);
    const valid = selected.filter((file) => !validateSelection(file));
    this.files = valid.slice(0, this.MAX);
    this.selectionError = [
      selected.length > this.MAX ? 'Odjednom je dozvoljeno najviše 10 fotografija.' : '',
      selected.length !== valid.length
        ? 'Neispravne datoteke su izostavljene. Dozvoljeni su JPG, PNG, WEBP i HEIC do 25 MB.'
        : '',
    ]
      .filter(Boolean)
      .join(' ');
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
      note = this.message;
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
            }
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
    if (this.done) this.message = '';
    else
      this.uploadError =
        'Uspješno poslano: ' +
        this.successful +
        ' od ' +
        this.files.length +
        '. ' +
        (Object.values(this.fileErrors)[0] || 'Pokušajte ponovno poslati neuspjele fotografije.');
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
