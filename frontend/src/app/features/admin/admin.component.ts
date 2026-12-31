import { GoogleButtonComponent } from '../../core/google-button.component';
import { Component, OnDestroy, inject } from '@angular/core';
import { NgStyle } from '@angular/common';
import { ApiService, guestEventUrl } from '../../core/api.service';
import {
  DashboardStats,
  EventPayload,
  EventSummary,
  Guest,
  GuestPayload,
  Photo,
  RecentPhoto,
  mediaKind,
} from '../../core/models';
import {
  StatCardComponent,
  EventsTableComponent,
  GuestsPanelComponent,
  PhotoFoldersComponent,
  NewEventModalComponent,
  EditEventModalComponent,
  QrCardComponent,
  QrModalComponent,
} from './admin-widgets';

type AdminPage = 'organizers' | 'dashboard' | 'events' | 'photos' | 'guests' | 'qr';
const emptyStats = (): DashboardStats => ({
  totalEvents: 0,
  activeEvents: 0,
  totalPhotos: 0,
  pendingPhotos: 0,
  approvedPhotos: 0,
  rejectedPhotos: 0,
  storage: { usedGB: 0, totalGB: 100 },
});

@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [
    GoogleButtonComponent,
    NgStyle,
    StatCardComponent,
    EventsTableComponent,
    GuestsPanelComponent,
    PhotoFoldersComponent,
    NewEventModalComponent,
    EditEventModalComponent,
    QrCardComponent,
    QrModalComponent,
  ],
  templateUrl: './admin.component.html',
  styleUrl: './admin.component.scss',
})
export class AdminComponent implements OnDestroy {
  private readonly api = inject(ApiService);
  readonly Math = Math;
  authenticated = false;
  organizers: {
    id: number;
    email: string;
    eventName: string | null;
    state: string;
  }[] = [];
  async loadOrganizers() {
    const gen = this.generation;
    this.loading = true;
    this.error = '';
    try {
      const users = await this.api.organizers();
      if (gen === this.generation) this.organizers = users;
    } catch (e) {
      if (gen === this.generation) this.error = this.getError(e);
    } finally {
      if (gen === this.generation) this.loading = false;
    }
  }
  async approve(id: number, email: string, grant: boolean) {
    if (
      this.busy ||
      !confirm((grant ? 'Odobriti jedan događaj za ' : 'Povući odobrenje za ') + email + '?')
    )
      return;
    const gen = this.generation;
    this.busy = true;
    try {
      await this.api.approve(id, grant);
      if (gen === this.generation) await this.loadOrganizers();
    } catch (e) {
      if (gen === this.generation) this.error = this.getError(e);
    } finally {
      if (gen === this.generation) this.busy = false;
    }
  }
  authenticating = false;
  authError = '';
  stats = emptyStats();
  events: EventSummary[] = [];
  readonly mediaKind = mediaKind;
  recentPhotos: RecentPhoto[] = [];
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
          (this.statusFilter === 'active' && event.isActive) ||
          (this.statusFilter === 'inactive' && !event.isActive))
    );
  }
  get guestLink() {
    return this.selectedEvent ? guestEventUrl(this.selectedEvent.slug) : '';
  }
  get totalGuests() {
    return this.events.reduce((sum, e) => sum + (e.guestCount || 0), 0);
  }
  get pageTitle() {
    return {
      dashboard: 'Dashboard',
      organizers: 'Korisnici',
      events: 'Događaji',
      photos: 'Uspomene',
      guests: 'Gosti',
      qr: 'QR kodovi',
    }[this.activePage];
  }

  async login(credential: string) {
    if (this.authenticating) return;
    const gen = ++this.generation;
    this.authenticating = true;
    this.authError = '';
    try {
      const { token } = await this.api.adminLogin(credential);
      if (gen !== this.generation) return;
      this.api.setAdminToken(token);
      const dashboard = await this.api.dashboard();
      if (gen !== this.generation) return;
      this.stats = dashboard.stats || emptyStats();
      this.recentPhotos = dashboard.recentPhotos || [];
      this.authenticated = true;
      this.loading = true;
      try {
        this.events = await this.api.events();
      } catch (e) {
        this.error = this.getError(e);
      } finally {
        this.loading = false;
      }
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
    this.organizers = [];
    this.authenticated = false;
    this.authenticating = false;
    this.stats = emptyStats();
    this.events = [];
    this.recentPhotos = [];
    this.allPhotos = [];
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

  private async loadDashboard() {
    const gen = this.generation;
    this.loading = true;
    try {
      const [dashboard, events] = await Promise.all([this.api.dashboard(), this.api.events()]);
      if (gen !== this.generation) return;
      this.stats = dashboard.stats || emptyStats();
      this.events = events || [];
      this.recentPhotos = dashboard.recentPhotos || [];
      if (this.selectedEvent)
        this.selectedEvent = this.events.find((e) => e.id === this.selectedEvent?.id) || null;
    } catch (e) {
      if (gen === this.generation) this.error = this.getError(e);
    } finally {
      if (gen === this.generation) this.loading = false;
    }
  }

  private async loadPhotos() {
    const gen = this.generation;
    try {
      const data = await this.api.allPhotos();
      if (gen === this.generation) this.allPhotos = data || [];
    } catch (e) {
      if (gen === this.generation) this.error = this.getError(e);
    }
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
    this.activePage = page;
    this.error = '';
    if (page === 'organizers') void this.loadOrganizers();
    if (page === 'photos') void this.loadPhotos();
    if (page === 'guests') void this.loadGuests();
  }
  setGuestEventId(id: string) {
    this.guestEventId = id;
    this.guests = [];
    this.error = '';
    void this.loadGuests();
  }
  setShowNewEvent(value: boolean) {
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
      await this.api.createEvent(payload);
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
