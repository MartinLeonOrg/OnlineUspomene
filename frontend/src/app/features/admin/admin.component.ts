import { ArrowIconComponent } from '../../core/arrow-icon.component';
import { PlanComponent, plans } from './plan.component';
import type { ArchiveItem } from '../account/owner-archive';
import { Organizer } from '../../core/models';
import { GoogleButtonComponent } from '../../core/google-button.component';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ApiService, guestEventUrl } from '../../core/api.service';
import { EventPayload, EventSummary, Guest, GuestPayload, Photo } from '../../core/models';
import {
  EventsTableComponent,
  GuestsPanelComponent,
  PhotoFoldersComponent,
  NewEventModalComponent,
  EditEventModalComponent,
  QrModalComponent,
} from './admin-widgets';

type AdminPage = 'organizers' | 'dashboard' | 'events' | 'photos' | 'guests';
@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [
    ArrowIconComponent,
    PlanComponent,
    GoogleButtonComponent,
    EventsTableComponent,
    GuestsPanelComponent,
    PhotoFoldersComponent,
    NewEventModalComponent,
    EditEventModalComponent,
    QrModalComponent,
  ],
  templateUrl: './admin.component.html',
  styleUrl: './admin.component.scss',
})
export class AdminComponent implements OnDestroy, OnInit {
  readonly plans = plans;
  private readonly api = inject(ApiService);
  authenticated = false;
  organizers: Organizer[] = [];
  customer: Organizer | null = null;
  creatingFor: Organizer | null = null;
  payment = 'all';
  notice = '';
  openPlan(u: Organizer) {
    this.notice = this.error = '';
    this.customer = u;
  }
  savePlan(data: unknown) {
    const u = this.customer;
    if (!u) return;
    const gen = this.generation;
    void this.action(async () => {
      await this.api.savePackage(u.id, data);
      if (gen !== this.generation) return;
      this.customer = null;
      this.notice = 'Paket je spremljen za ' + u.email + '.';
      await this.loadDashboard();
    });
  }
  createFor(u: Organizer) {
    this.creatingFor = u;
    this.showNewEvent = true;
    this.error = '';
  }
  ngOnInit() {
    if (this.api.hasAdminSession) void this.login();
  }
  userQuery = '';
  userFilter = 'all';
  get waiting() {
    return this.organizers.filter((u) => u.state === 'waiting');
  }
  get requests() {
    return this.organizers.filter((u) => u.helpRequested || u.extensionDays);
  }
  get visibleUsers() {
    const term = this.userQuery.trim().toLowerCase();
    return this.organizers.filter(
      (u) =>
        (this.payment === 'all' || (this.payment === 'paid') === !!u.paidAt) &&
        (this.userFilter === 'all' ||
          (this.userFilter === 'requests'
            ? !!(u.helpRequested || u.extensionDays)
            : u.state === this.userFilter)) &&
        (u.email + ' ' + (u.eventName || '')).toLowerCase().includes(term)
    );
  }
  get activeEvents() {
    const now = new Date();
    const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10);
    const order = (e: EventSummary) =>
      !e.eventDate ? '1' : (e.eventDate < today ? '2' : '0') + e.eventDate;
    return this.events
      .filter((e) => e.isActive && e.available !== false)
      .sort((a, b) => order(a).localeCompare(order(b)));
  }
  dateLabel(date: string | null) {
    return date ? date.slice(0, 10).split('-').reverse().join('.') + '.' : 'Bez datuma';
  }
  openWaiting() {
    this.payment = 'all';
    this.userFilter = 'waiting';
    this.userQuery = '';
    this.setActivePage('organizers');
  }
  openRequests() {
    this.payment = 'all';
    this.userFilter = 'requests';
    this.userQuery = '';
    this.setActivePage('organizers');
  }
  openUserEvent(u: Organizer) {
    this.search = this.events.find((e) => e.id === u.eventId)?.slug || u.eventName || '';
    this.statusFilter = 'all';
    this.setActivePage('events');
  }
  dismissRequest(u: Organizer, kind: 'setup' | 'extension') {
    if (!confirm('Zatvoriti zahtjev bez promjene paketa ili događaja?')) return;
    void this.action(async () => {
      await this.api.dismissRequest(u.id, kind);
      await this.loadDashboard();
    });
  }
  async approve(id: number, email: string, grant: boolean) {
    if (
      this.busy ||
      !confirm(
        (grant ? 'Ručno odobriti kreiranje jednog događaja za ' : 'Povući odobrenje za ') +
          email +
          '?'
      )
    )
      return;
    const gen = this.generation;
    this.busy = true;
    try {
      await this.api.approve(id, grant);
      if (gen === this.generation) await this.loadDashboard();
    } catch (e) {
      if (gen === this.generation) this.error = this.getError(e);
    } finally {
      if (gen === this.generation) this.busy = false;
    }
  }
  authenticating = false;
  authError = '';
  events: EventSummary[] = [];
  allPhotos: Photo[] = [];
  guests: Guest[] = [];
  loading = false;
  busy = false;
  error = '';
  activePage: AdminPage = 'dashboard';
  selectedEvent: EventSummary | null = null;
  showQR = false;
  showNewEvent = false;
  editingEvent: EventSummary | null = null;
  search = '';
  statusFilter = 'all';
  guestEventId = '';
  private guestRequest = 0;
  private generation = 0;

  get filteredEvents() {
    const search = this.search.toLowerCase();
    return this.events.filter(
      (event) =>
        (event.name.toLowerCase().includes(search) || event.slug.toLowerCase().includes(search)) &&
        (this.statusFilter === 'all' ||
          (this.statusFilter === 'active' && event.isActive && event.available !== false) ||
          (this.statusFilter === 'expired' && event.isActive && event.available === false) ||
          (this.statusFilter === 'inactive' && !event.isActive))
    );
  }
  get guestLink() {
    return this.selectedEvent ? guestEventUrl(this.selectedEvent.slug) : '';
  }
  get pageTitle() {
    return {
      dashboard: 'Dashboard',
      organizers: 'Korisnici',
      events: 'Događaji',
      photos: 'Uspomene',
      guests: 'Gosti',
    }[this.activePage];
  }

  async login(credential?: string) {
    if (this.authenticating) return;
    const gen = ++this.generation;
    this.authenticating = true;
    this.authError = '';
    try {
      if (credential) {
        const { token } = await this.api.adminLogin(credential);
        if (gen !== this.generation) return;
        this.api.setAdminToken(token);
      }
      await this.loadDashboard(true);
      if (gen !== this.generation) return;
      this.authenticated = true;
    } catch (e) {
      if (gen === this.generation) {
        this.api.endSession();
        this.authError = this.getError(e);
      }
    } finally {
      if (gen === this.generation) this.authenticating = false;
    }
  }
  logout() {
    this.generation++;
    this.guestRequest++;
    this.api.endSession();
    this.userFilter = this.statusFilter = 'all';
    this.userQuery = this.search = '';
    this.customer = this.creatingFor = null;
    this.payment = 'all';
    this.notice = '';
    this.organizers = [];
    this.authenticated = false;
    this.authenticating = false;
    this.events = [];
    this.allPhotos = [];
    this.galleryEvent = null;
    this.zipGroups = [];
    this.zipProgress = '';
    this.guests = [];
    this.showQR = false;
    this.selectedEvent = null;
    this.showNewEvent = false;
    this.editingEvent = null;
    this.error = '';
    this.authError = '';
    this.loading = false;
    this.busy = false;
    this.activePage = 'dashboard';
    this.guestEventId = '';
  }
  ngOnDestroy() {
    this.logout();
  }
  private getError(e: unknown) {
    return e instanceof Error ? e.message : 'Dogodila se greška.';
  }

  async loadDashboard(throwOnError = false) {
    const gen = this.generation;
    this.loading = true;
    this.error = '';
    try {
      const [users, events] = await Promise.all([this.api.organizers(), this.api.events()]);
      if (gen !== this.generation) return;
      this.organizers = users;
      this.events = events;
      if (this.selectedEvent)
        this.selectedEvent = this.events.find((e) => e.id === this.selectedEvent?.id) || null;
      if (this.galleryEvent)
        this.galleryEvent = this.events.find((e) => e.id === this.galleryEvent?.id) || null;
    } catch (e) {
      if (gen === this.generation) this.error = this.getError(e);
      if (throwOnError) throw e;
    } finally {
      if (gen === this.generation) this.loading = false;
    }
  }

  galleryEvent: EventSummary | null = null;
  zipGroups: ArchiveItem[][] = [];
  zipProgress = '';
  openGallery(event: EventSummary) {
    if (this.busy || this.loading) return;
    this.galleryEvent = event;
    this.activePage = 'photos';
    this.allPhotos = [];
    this.zipGroups = [];
    this.notice = '';
    void this.action(async () => {
      this.allPhotos = await this.api.allPhotos(event.id);
    });
  }
  archive(part?: number) {
    const event = this.galleryEvent;
    if (!event) return;
    void this.action(async () => {
      try {
        const { makeZip, splitArchive } = await import('../account/owner-archive');
        this.zipProgress = 'Pripremam ZIP…';
        if (part === undefined) {
          this.zipGroups = [];
          const files: ArchiveItem[] = [];
          let cursor = 0;
          for (;;) {
            const { items } = await this.api.archiveList(event.id, cursor);
            files.push(...items);
            if (items.length < 500) break;
            cursor = items[items.length - 1].id;
          }
          if (!files.length) throw new Error('Nema dostupnih uspomena.');
          this.zipGroups = splitArchive(files);
          if (this.zipGroups.length > 1) return;
        }
        const index = part ?? 0;
        const items = this.zipGroups[index];
        const blob = await makeZip(
          items,
          (id) => this.api.archiveFile(event.id, id),
          (n) => (this.zipProgress = 'Pripremam ZIP · ' + n + ' / ' + items.length)
        );
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ReMoment-' + event.id + '-' + (index + 1) + '.zip';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        this.notice = 'Preuzimanje je pokrenuto.';
      } finally {
        this.zipProgress = '';
      }
    });
  }

  private async loadGuests() {
    const id = this.guestEventId,
      version = ++this.guestRequest;
    if (!id) {
      this.guests = [];
      return;
    }
    try {
      const data = await this.api.guests(Number(id));
      if (version === this.guestRequest) this.guests = data || [];
    } catch (e) {
      if (version === this.guestRequest) this.error = this.getError(e);
    }
  }

  setActivePage(page: AdminPage) {
    if (this.busy || this.loading) return;
    this.notice = '';
    this.activePage = page;
    this.error = '';
    if (page === 'organizers' || page === 'dashboard') void this.loadDashboard();
    if (page === 'guests') void this.loadGuests();
  }
  setGuestEventId(id: string) {
    this.guestEventId = id;
    this.guests = [];
    this.error = '';
    void this.loadGuests();
  }
  setShowNewEvent(value: boolean) {
    this.creatingFor = null;
    this.showNewEvent = value;
  }
  setEditingEvent(event: EventSummary | null) {
    this.editingEvent = event;
  }
  setShowQR(value: boolean) {
    this.showQR = value;
  }

  private async action(operation: () => Promise<void>) {
    if (this.busy) return;
    const gen = this.generation;
    this.busy = true;
    this.error = '';
    try {
      await operation();
    } catch (e) {
      if (gen === this.generation) this.error = this.getError(e);
    } finally {
      if (gen === this.generation) this.busy = false;
    }
  }
  handleCreateEvent(payload: EventPayload) {
    return this.action(async () => {
      await this.api.createEvent(payload, this.creatingFor?.id);
      if (this.creatingFor) this.notice = 'Događaj je kreiran za ' + this.creatingFor.email + '.';
      this.creatingFor = null;
      this.showNewEvent = false;
      await this.loadDashboard();
    });
  }
  handleUpdateEvent(value: { id: number; payload: EventPayload }) {
    return this.action(async () => {
      await this.api.updateEvent(value.id, value.payload);
      this.editingEvent = null;
      await this.loadDashboard();
    });
  }
  handleDeleteEvent(event: EventSummary) {
    if (!confirm('Obrisati "' + event.name + '" i sve njegove uspomene?')) return;
    return this.action(async () => {
      await this.api.deleteEvent(event.id);
      await this.loadDashboard();
    });
  }
  handleToggleActive(event: EventSummary | null) {
    if (!event) return;
    return this.action(async () => {
      const updated = await this.api.toggleEvent(event.id, !event.isActive);
      if (this.selectedEvent?.id === event.id)
        this.selectedEvent = {
          ...this.selectedEvent,
          isActive: updated.isActive,
        };
      await this.loadDashboard();
    });
  }
  handleRegenerateSlug(event: EventSummary | null) {
    if (!event) return;
    return this.action(async () => {
      const updated = await this.api.regenerate(event.id);
      if (this.selectedEvent?.id === event.id)
        this.selectedEvent = {
          ...this.selectedEvent,
          slug: updated.slug,
          isActive: updated.isActive,
        };
      await this.loadDashboard();
    });
  }
  handleDeletePhoto(id: number) {
    if (!confirm('Trajno obrisati uspomenu?')) return;
    return this.action(async () => {
      await this.api.deletePhoto(id);
      this.allPhotos = this.allPhotos.filter((p) => p.id !== id);
      this.zipGroups = [];
      await this.loadDashboard();
    });
  }
  handleAddGuest(payload: GuestPayload) {
    if (!this.guestEventId) return;
    return this.action(async () => {
      await this.api.addGuest(Number(this.guestEventId), payload);
      await this.loadGuests();
      await this.loadDashboard();
    });
  }
  handleDeleteGuest(id: number) {
    if (!confirm('Ukloniti gosta s popisa?')) return;
    return this.action(async () => {
      await this.api.deleteGuest(id);
      await this.loadGuests();
      await this.loadDashboard();
    });
  }
}
