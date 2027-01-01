import { PlanComponent, plans } from './plan.component';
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
  QrCardComponent,
  QrModalComponent,
} from './admin-widgets';

type AdminPage = 'organizers' | 'dashboard' | 'events' | 'photos' | 'guests' | 'qr';
@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [
    PlanComponent,
    GoogleButtonComponent,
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
  get visibleUsers() {
    const term = this.userQuery.trim().toLowerCase();
    return this.organizers.filter(
      (u) =>
        (this.payment === 'all' || (this.payment === 'paid') === !!u.paidAt) &&
        (this.userFilter === 'all' || u.state === this.userFilter) &&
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
    return this.events.filter((e) => e.isActive).sort((a, b) => order(a).localeCompare(order(b)));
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
          (this.statusFilter === 'active' && event.isActive) ||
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
      qr: 'QR kodovi',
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
      await this.api.dashboard();
      if (gen !== this.generation) return;
      this.authenticated = true;
      await this.loadDashboard();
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

  async loadDashboard() {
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
    if (this.busy || this.loading) return;
    this.notice = '';
    this.activePage = page;
    this.error = '';
    if (page === 'organizers' || page === 'dashboard') void this.loadDashboard();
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
