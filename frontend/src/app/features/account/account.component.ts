import { ArrowIconComponent } from '../../core/arrow-icon.component';
import type { ArchiveItem } from './owner-archive';
import { GoogleButtonComponent } from '../../core/google-button.component';
import { ApiService } from '../../core/api.service';
import { Router } from '@angular/router';
import { Component, ElementRef, OnInit, ViewChild, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import QRCode from 'qrcode';
import { environment } from '../../../environments/environment';
import { EventSummary, MediaKind } from '../../core/models';
import { eventOptions } from '../../core/event-options';
import { QrPrintComponent } from '../../core/qr-print.component';
import { EventOptionsComponent } from '../admin/event-options.component';

type Overview = EventSummary & {
  usedBytes?: number;
  totalMedia?: number;
  unknownSize?: boolean;
  available?: boolean;
  expiresAt?: string | null;
};
type GalleryItem = ArchiveItem & {
  url: string;
  originalName: string | null;
  kind: MediaKind;
  guest: string | null;
  message: string | null;
  hidden: boolean;
  uploaded: string;
};
const key = 'remoment.account';
@Component({
  selector: 'app-account',
  standalone: true,
  imports: [
    ArrowIconComponent,
    GoogleButtonComponent,
    FormsModule,
    DatePipe,
    EventOptionsComponent,
    QrPrintComponent,
  ],
  templateUrl: './account.component.html',
  styleUrl: './account.component.scss',
})
export class AccountComponent implements OnInit {
  private readonly adminApi = inject(ApiService);
  private readonly router = inject(Router);
  packageGb = 5;
  packageDays = 30;
  canCreate = false;
  helpRequested = false;
  extensionDays = 0;
  extensionChoice = 30;
  qrOpen = false;
  googleLogin(credential: string) {
    if (this.token) return;
    this.run(async () => {
      const { token, role } = await this.api<{ token: string; role?: string }>('google', {
        credential,
        dashboard: true,
      });
      if (role === 'admin') {
        this.clear();
        this.adminApi.setAdminToken(token);
        try {
          if (!(await this.router.navigateByUrl('/admin', { replaceUrl: true })))
            throw new Error('Ponovite prijavu.');
        } catch (e) {
          this.adminApi.endSession();
          throw e;
        }
        return;
      }
      sessionStorage.setItem(key, token);
      this.token = token;
      this.challenge = this.code = '';
      await this.load();
    });
  }
  email = '';
  code = '';
  challenge = '';
  token = sessionStorage.getItem(key) || '';
  loaded = false;
  busy = false;
  error = '';
  notice = '';
  event: Overview | null = null;
  editing = false;
  name = '';
  date = '';
  settings = eventOptions();
  link = '';
  qr = '';
  ngOnInit() {
    if (this.token)
      this.run(async () => {
        await this.load();
        if (this.galleryOpen) {
          this.selected.clear();
          this.groups = [];
          await this.galleryPage();
        }
      });
  }
  private clear() {
    sessionStorage.removeItem(key);
    this.token = this.code = this.challenge = this.name = this.date = this.qr = this.link = '';
    this.canCreate = this.loaded = this.editing = this.helpRequested = false;
    this.extensionDays = 0;
    this.settings = eventOptions();
    this.resetGallery();
    this.event = null;
  }
  private async api<T>(path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (this.token) headers['Authorization'] = 'Bearer ' + this.token;
    const response = await fetch(environment.workerUrl + '/account/' + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
    });
    if (response.status === 401) this.clear();
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Zahtjev nije uspio.');
    return data;
  }
  async run(action: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.error = this.notice = '';
    try {
      await action();
    } catch (e) {
      this.error =
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : 'Veza nije uspjela. Pokušajte ponovno.';
    } finally {
      this.busy = false;
    }
  }
  send() {
    this.run(async () => {
      this.challenge = (
        await this.api<{ challenge: string }>('code', { email: this.email })
      ).challenge;
      this.code = '';
    });
  }
  verify() {
    this.run(async () => {
      const { token } = await this.api<{ token: string }>('verify', {
        challenge: this.challenge,
        code: this.code,
      });
      sessionStorage.setItem(key, token);
      this.token = token;
      this.challenge = this.code = '';
      await this.load();
    });
  }
  async load() {
    const me = await this.api<{
      email: string;
      canCreate: boolean;
      helpRequested?: boolean;
      extensionDays?: number;
      packageGb: number;
      packageDays: number;
      event: Overview | null;
    }>('me');
    this.packageGb = me.packageGb ?? 5;
    this.packageDays = me.packageDays ?? 30;
    this.email = me.email;
    this.canCreate = me.canCreate === true;
    this.helpRequested = !!me.helpRequested;
    this.extensionDays = me.extensionDays || 0;
    this.loaded = true;
    await this.show(me.event);
  }
  async show(item: Overview | null) {
    if (this.event?.id !== item?.id || item?.available === false || !item?.isActive)
      this.resetGallery();
    this.event = item;
    this.editing = false;
    this.qr = '';
    if (item) {
      this.link = environment.guestSiteUrl + '/e/' + encodeURIComponent(item.slug);
      if (this.qrOpen && this.active)
        this.qr = await QRCode.toDataURL(this.link, { width: 720, margin: 4 });
    }
  }
  edit() {
    if (!this.event && !this.canCreate) return;
    this.error = this.notice = '';
    this.resetGallery();
    this.name = this.event?.name || '';
    this.date = this.event?.eventDate || '';
    this.settings = structuredClone(eventOptions(this.event?.options));
    this.editing = true;
  }
  save() {
    this.run(async () => {
      const updated = await this.api<EventSummary>(
        this.event ? 'events/' + this.event.id : 'events',
        {
          name: this.name.trim(),
          eventDate: this.date,
          options: this.settings,
        }
      );
      this.notice = this.event ? 'Promjene su spremljene.' : 'Događaj je spreman za goste.';
      await this.show(updated);
      await this.load();
      window.scrollTo(0, 0);
    });
  }
  galleryOpen = false;
  galleryKind: MediaKind | 'all' = 'all';
  readonly filters: { kind: MediaKind | 'all'; label: string }[] = [
    { kind: 'all', label: 'Sve' },
    { kind: 'photo', label: 'Fotografije' },
    { kind: 'video', label: 'Videozapisi' },
    { kind: 'audio', label: 'Glasovne poruke' },
  ];
  items: GalleryItem[] = [];
  next: number | null = null;
  selected = new Map<number, GalleryItem>();
  preview: GalleryItem | null = null;
  @ViewChild('galleryPreview', { static: true })
  private galleryPreview!: ElementRef<HTMLDialogElement>;
  groups: ArchiveItem[][] = [];
  archiveMode: 'all' | 'selected' = 'all';
  private resetGallery() {
    this.galleryOpen = false;
    this.qrOpen = false;
    this.galleryKind = 'all';
    this.items = [];
    this.next = null;
    this.selected.clear();
    this.groups = [];
    this.archiveMode = 'all';
    this.closePreview();
  }
  get daysLeft() {
    if (!this.event?.expiresAt) return null;
    return Math.max(0, Math.ceil((Date.parse(this.event.expiresAt) - Date.now()) / 86400000));
  }
  async openQr() {
    if (!this.active) return;
    await this.run(async () => {
      this.galleryOpen = false;
      this.qrOpen = true;
      this.qr = await QRCode.toDataURL(this.link, { width: 720, margin: 4 });
    });
  }
  requestHelp(cancel = false) {
    this.run(async () => {
      await this.api('requests/setup', { cancel });
      await this.load();
      this.notice = cancel ? 'Zahtjev je povučen.' : 'Administrator vidi vaš zahtjev za pomoć.';
    });
  }
  requestExtension() {
    this.run(async () => {
      await this.api('requests/extension', { days: this.extensionChoice });
      await this.load();
      this.notice = 'Zahtjev za produljenje poslan. Administrator odlučuje o produljenju.';
    });
  }
  get totalMedia() {
    return this.event?.totalMedia ?? this.event?.totalPhotos ?? 0;
  }
  private async galleryPage(append = false) {
    if (!this.event || !this.active) return;
    if (append && !this.next) return;
    const cursor = append ? '&before=' + this.next : '';
    const data = await this.api<{ items: GalleryItem[]; next: number | null }>(
      'events/' + this.event.id + '/gallery?kind=' + this.galleryKind + cursor
    );
    this.items = append ? [...this.items, ...data.items] : data.items;
    this.next = data.next;
  }
  openGallery() {
    this.run(async () => {
      this.qrOpen = false;
      this.galleryOpen = true;
      this.items = [];
      this.next = null;
      this.selected.clear();
      this.invalidateSelectionZip();
      await this.galleryPage();
      setTimeout(() =>
        document.getElementById('owner-gallery')?.scrollIntoView({ block: 'start' })
      );
    });
  }
  filterGallery(kind: MediaKind | 'all') {
    this.run(async () => {
      this.galleryKind = kind;
      this.items = [];
      this.next = null;
      this.selected.clear();
      this.invalidateSelectionZip();
      await this.galleryPage();
    });
  }
  moreGallery() {
    this.run(() => this.galleryPage(true));
  }
  private invalidateSelectionZip() {
    if (this.archiveMode === 'selected') this.groups = [];
  }
  selectItem(item: GalleryItem) {
    this.invalidateSelectionZip();
    if (this.selected.has(item.id)) this.selected.delete(item.id);
    else this.selected.set(item.id, item);
  }
  get allSelected() {
    return this.items.length > 0 && this.items.every((x) => this.selected.has(x.id));
  }
  selectLoaded() {
    this.invalidateSelectionZip();
    if (this.allSelected) this.items.forEach((x) => this.selected.delete(x.id));
    else this.items.forEach((x) => this.selected.set(x.id, x));
  }
  showPreview(item: GalleryItem) {
    this.preview = item;
    this.galleryPreview.nativeElement.showModal();
  }
  closePreview() {
    this.galleryPreview?.nativeElement.close();
    this.preview = null;
  }
  moderate(action: 'hide' | 'show' | 'delete', items: GalleryItem[]) {
    if (!this.event || !items.length || this.busy) return;
    if (
      action === 'delete' &&
      !confirm('Trajno obrisati ' + items.length + ' uspomena? Ovo se ne može poništiti.')
    )
      return;
    const path = 'events/' + this.event.id + '/gallery';
    this.run(async () => {
      if (items.length > 80)
        throw new Error(
          'Za skrivanje, prikaz ili brisanje odaberite najviše 80 uspomena odjednom.'
        );
      await this.api(path, { action, ids: items.map((x) => x.id) });
      this.closePreview();
      this.selected.clear();
      this.groups = [];
      await this.load();
      await this.galleryPage();
      this.notice =
        action === 'delete'
          ? 'Uspomene su obrisane.'
          : action === 'hide'
            ? 'Uspomene su skrivene iz galerije gostiju.'
            : 'Uspomene su ponovno vidljive.';
    });
  }
  moderateSelected(action: 'hide' | 'show' | 'delete') {
    this.moderate(action, Array.from(this.selected.values()));
  }
  private async original(id: number) {
    const response = await fetch(
      environment.workerUrl +
        '/account/events/' +
        this.event?.id +
        '/archive/' +
        id +
        '?includeHidden=1',
      {
        headers: { Authorization: 'Bearer ' + this.token },
        redirect: 'error',
      }
    );
    if (response.status === 401) {
      this.clear();
      throw new Error('Prijava je istekla. Prijavite se ponovno.');
    }
    return response;
  }
  private downloadBlob(blob: Blob, name: string) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  downloadItem(item: GalleryItem) {
    this.run(async () => {
      const response = await this.original(item.id);
      if (!response.ok) throw new Error('Datoteka nije dostupna.');
      const blob = await response.blob();
      if (!blob.size || (item.bytes && blob.size !== item.bytes))
        throw new Error('Preuzimanje nije dovršeno.');
      this.downloadBlob(blob, item.originalName || 'uspomena-' + item.id);
    });
  }
  archiveSelected() {
    if (this.selected.size) this.archive(undefined, Array.from(this.selected.values()));
  }
  progress = '';
  get active() {
    return !!this.event?.isActive && this.event.available !== false;
  }
  size(bytes: number) {
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (bytes >= 1024 && i < 3) {
      bytes /= 1024;
      i++;
    }
    return bytes.toLocaleString('hr-HR', { maximumFractionDigits: 2 }) + ' ' + units[i];
  }
  archive(part?: number, selection?: ArchiveItem[]) {
    const event = this.event;
    if (!event || !this.active) return;
    const path = 'events/' + event.id + '/archive';
    this.run(async () => {
      try {
        this.progress = 'Pripremam popis…';
        const { makeZip, splitArchive } = await import('./owner-archive');
        if (part === undefined) {
          this.archiveMode = selection ? 'selected' : 'all';
          this.groups = [];
          const files: ArchiveItem[] = selection ? [...selection] : [];
          if (!selection) {
            let cursor = 0;
            for (;;) {
              const { items } = await this.api<{ items: ArchiveItem[] }>(
                path + '?after=' + cursor + '&includeHidden=1'
              );
              files.push(...items);
              if (items.length < 500) break;
              cursor = items[items.length - 1].id;
            }
          }
          this.groups = splitArchive(files);
          if (!files.length) throw new Error('Nema dostupnih uspomena.');
          if (this.groups.length > 1) return;
        }
        const index = part ?? 0;
        const items = this.groups[index];
        const blob = await makeZip(
          items,
          (id) => this.original(id),
          (n) => (this.progress = 'Pripremam ZIP · ' + n + ' / ' + items.length)
        );
        const filename =
          'ReMoment-' +
          event.id +
          (this.archiveMode === 'selected' ? '-odabir' : '') +
          '-' +
          (index + 1) +
          '.zip';
        this.downloadBlob(blob, filename);
        this.notice = 'Pokrenuto je preuzimanje datoteke ' + filename + '.';
      } finally {
        this.progress = '';
      }
    });
  }
  copy() {
    this.run(async () => {
      await navigator.clipboard.writeText(this.link);
      this.notice = 'Poveznica je kopirana.';
    });
  }
  logout() {
    this.run(async () => {
      try {
        await this.api('logout', {});
      } finally {
        this.clear();
        this.email = '';
      }
    });
  }
}
