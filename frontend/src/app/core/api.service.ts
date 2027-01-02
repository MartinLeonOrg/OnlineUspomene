import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  Organizer,
  Dashboard,
  EventSummary,
  EventPayload,
  Guest,
  GuestPayload,
  Photo,
  PublicEvent,
} from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  // Only held in memory during the current page session, never bundled or persisted.
  private adminToken = '';

  setAdminToken(key: string) {
    this.adminToken = key;
  }
  adminLogin(credential: string) {
    return this.request<{ token: string }>('POST', '/account/admin-google', {
      credential,
    });
  }
  get hasAdminSession() {
    return !!this.adminToken;
  }
  savePackage(id: number, data: unknown) {
    return this.request('POST', '/admin/organizers/' + id + '/package', data, true);
  }
  organizers() {
    return this.request<Organizer[]>('GET', '/admin/organizers', undefined, true);
  }
  approve(id: number, grant: boolean) {
    return this.request(
      'POST',
      '/admin/organizers/' + id + (grant ? '/approve' : '/revoke'),
      {},
      true
    );
  }
  endSession() {
    if (this.adminToken)
      void this.request('POST', '/admin/logout', {}, true).catch(() => undefined);
    this.adminToken = '';
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    admin = false
  ): Promise<T> {
    const headers = admin
      ? new HttpHeaders({ Authorization: 'Bearer ' + this.adminToken })
      : undefined;
    try {
      return await firstValueFrom(
        this.http.request<T>(method, environment.workerUrl + path, {
          body,
          headers,
        })
      );
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        const msg = error.error?.error;
        if (error.status === 401)
          throw new Error('Prijava nije valjana ili je istekla. Prijavite se ponovno.');
        throw new Error(
          typeof msg === 'string'
            ? msg
            : error.status === 0
              ? 'Nije moguće povezati se s poslužiteljem.'
              : 'API greška: ' + error.status
        );
      }
      throw error;
    }
  }

  getEvent(slug: string) {
    return this.request<PublicEvent>('GET', '/events/' + encodeURIComponent(slug));
  }
  book(slug: string) {
    return this.request<{ id: number; guest: string; message: string }[]>(
      'GET',
      '/events/' + encodeURIComponent(slug) + '/book'
    );
  }
  sign(slug: string, guest: string, message: string, visitor: string) {
    return this.request('POST', '/events/' + encodeURIComponent(slug) + '/book', {
      guest,
      message,
      visitor,
    });
  }
  react(slug: string, id: number, liked: boolean, visitor: string) {
    return this.request<{ hearts: number }>(
      'POST',
      '/events/' + encodeURIComponent(slug) + '/heart/' + id,
      { liked, visitor }
    );
  }
  getPhotos(slug: string) {
    return this.request<Photo[]>('GET', '/events/' + encodeURIComponent(slug) + '/media');
  }
  dashboard() {
    return this.request<Dashboard>('GET', '/admin/dashboard?includeMedia=1', undefined, true);
  }
  events() {
    return this.request<EventSummary[]>('GET', '/admin/events', undefined, true);
  }
  createEvent(data: EventPayload, owner?: number) {
    return this.request<EventSummary>(
      'POST',
      owner ? '/admin/organizers/' + owner + '/events' : '/admin/events',
      data,
      true
    );
  }
  updateEvent(id: number, data: EventPayload) {
    return this.request<EventSummary>('POST', '/admin/events/' + id, data, true);
  }
  deleteEvent(id: number) {
    return this.request<{ ok: boolean }>('DELETE', '/admin/events/' + id, undefined, true);
  }
  toggleEvent(id: number, active: boolean) {
    return this.request<{ id: number; isActive: boolean }>(
      'POST',
      '/admin/events/' + id + (active ? '/activate' : '/deactivate'),
      undefined,
      true
    );
  }
  regenerate(id: number) {
    return this.request<{ id: number; slug: string; isActive: boolean }>(
      'POST',
      '/admin/events/' + id + '/regenerate-slug',
      undefined,
      true
    );
  }
  allPhotos(eventId?: number) {
    return this.request<Photo[]>(
      'GET',
      '/admin/photos?includeMedia=1' + (eventId ? '&eventId=' + eventId : ''),
      undefined,
      true
    );
  }
  dismissRequest(id: number, kind: 'setup' | 'extension') {
    return this.request(
      'POST',
      '/admin/organizers/' + id + '/requests/' + kind + '/dismiss',
      {},
      true
    );
  }
  archiveList(id: number, after: number) {
    return this.request<{ items: { id: number; mime: string; bytes: number | null }[] }>(
      'GET',
      '/admin/events/' + id + '/archive?after=' + after,
      undefined,
      true
    );
  }
  archiveFile(id: number, photo: number) {
    return fetch(environment.workerUrl + '/admin/events/' + id + '/archive/' + photo, {
      headers: { Authorization: 'Bearer ' + this.adminToken },
      redirect: 'error',
    });
  }
  deletePhoto(id: number) {
    return this.request<{ ok: boolean }>('DELETE', '/admin/photos/' + id, undefined, true);
  }
  guests(eventId: number) {
    return this.request<Guest[]>('GET', '/admin/events/' + eventId + '/guests', undefined, true);
  }
  addGuest(eventId: number, data: GuestPayload) {
    return this.request<Guest>('POST', '/admin/events/' + eventId + '/guests', data, true);
  }
  deleteGuest(id: number) {
    return this.request<{ ok: boolean }>('DELETE', '/admin/guests/' + id, undefined, true);
  }
}

export function guestEventUrl(slug: string) {
  return environment.guestSiteUrl + '/e/' + encodeURIComponent(slug);
}
