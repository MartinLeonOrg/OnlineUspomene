import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import {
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
  private adminKey = '';

  setAdminKey(key: string) {
    this.adminKey = key;
  }
  clearAdminKey() {
    this.adminKey = '';
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    admin = false
  ): Promise<T> {
    const headers = admin ? new HttpHeaders({ 'X-Admin-Key': this.adminKey }) : undefined;
    try {
      return await firstValueFrom(
        this.http.request<T>(method, environment.workerUrl + path, { body, headers })
      );
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        const msg = error.error?.error;
        if (error.status === 401) throw new Error('Neautoriziran pristup. Provjerite admin ključ.');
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
  createEvent(data: EventPayload) {
    return this.request<EventSummary>('POST', '/admin/events', data, true);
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
  allPhotos() {
    return this.request<Photo[]>('GET', '/admin/photos?includeMedia=1', undefined, true);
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
