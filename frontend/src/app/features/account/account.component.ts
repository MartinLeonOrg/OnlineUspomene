import type { ArchiveItem } from './owner-archive';
import { GoogleButtonComponent } from '../../core/google-button.component';
import { ApiService } from '../../core/api.service';
import { Router } from '@angular/router';
import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import QRCode from 'qrcode';
import { environment } from '../../../environments/environment';
import { EventSummary } from '../../core/models';
import { eventOptions } from '../../core/event-options';
import { EventOptionsComponent } from '../admin/event-options.component';

type Overview = EventSummary & {
  usedBytes?: number;
  unknownSize?: boolean;
  available?: boolean;
  expiresAt?: string | null;
};
const key = 'remoment.account';
@Component({
  selector: 'app-account',
  standalone: true,
  imports: [GoogleButtonComponent, FormsModule, DatePipe, EventOptionsComponent],
  templateUrl: './account.component.html',
  styleUrl: './account.component.scss',
})
export class AccountComponent implements OnInit {
  private readonly adminApi = inject(ApiService);
  private readonly router = inject(Router);
  packageGb = 5;
  packageDays = 30;
  canCreate = false;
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
    if (this.token) this.run(() => this.load());
  }
  private clear() {
    sessionStorage.removeItem(key);
    this.token = this.code = this.challenge = this.name = this.date = this.qr = this.link = '';
    this.canCreate = this.loaded = this.editing = false;
    this.settings = eventOptions();
    this.groups = [];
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
      packageGb: number;
      packageDays: number;
      event: Overview | null;
    }>('me');
    this.packageGb = me.packageGb ?? 5;
    this.packageDays = me.packageDays ?? 30;
    this.email = me.email;
    this.canCreate = me.canCreate === true;
    this.loaded = true;
    await this.show(me.event);
  }
  async show(item: Overview | null) {
    this.groups = [];
    this.event = item;
    this.editing = false;
    this.qr = '';
    if (item) {
      this.link = environment.guestSiteUrl + '/e/' + encodeURIComponent(item.slug);
      this.qr = await QRCode.toDataURL(this.link, { width: 720, margin: 4 });
    }
  }
  edit() {
    if (!this.event && !this.canCreate) return;
    this.error = this.notice = '';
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
  groups: ArchiveItem[][] = [];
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
  archive(part?: number) {
    const event = this.event;
    if (!event || !this.active) return;
    const path = 'events/' + event.id + '/archive';
    this.run(async () => {
      try {
        this.progress = 'Pripremam popis…';
        const { makeZip, splitArchive } = await import('./owner-archive');
        if (part === undefined) {
          const files: ArchiveItem[] = [];
          let cursor = 0;
          for (;;) {
            const { items } = await this.api<{ items: ArchiveItem[] }>(path + '?after=' + cursor);
            files.push(...items);
            if (items.length < 500) break;
            cursor = items[items.length - 1].id;
          }
          this.groups = splitArchive(files);
          if (!files.length) throw new Error('Nema dostupnih uspomena.');
          if (this.groups.length > 1) return;
        }
        const index = part ?? 0;
        const items = this.groups[index];
        const blob = await makeZip(
          items,
          async (id) => {
            const response = await fetch(environment.workerUrl + '/account/' + path + '/' + id, {
              headers: { Authorization: 'Bearer ' + this.token },
              redirect: 'error',
            });
            if (response.status === 401) {
              this.clear();
              throw new Error('Prijava je istekla. Prijavite se ponovno.');
            }
            return response;
          },
          (n) => (this.progress = 'Pripremam ZIP · ' + n + ' / ' + items.length)
        );
        const a = document.createElement('a');
        const url = URL.createObjectURL(blob);
        a.href = url;
        a.download = 'ReMoment-' + event.id + '-' + (index + 1) + '.zip';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        this.notice = 'Pokrenuto je preuzimanje datoteke ' + a.download + '.';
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
