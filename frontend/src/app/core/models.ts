import type { EventOptions } from './event-options';
export type MediaKind = 'photo' | 'video' | 'audio';

export interface PublicEvent {
  options?: EventOptions;
  id: number;
  slug: string;
  name: string;
  eventDate: string | null;
  active: boolean;
  retentionDays?: number;
  storageLimitBytes?: number;
}

export interface Organizer {
  id: number;
  email: string;
  eventName: string | null;
  helpRequested?: boolean;
  extensionDays?: number;
  eventId: number | null;
  state: string;
  plan: string;
  priceCents: number | null;
  paidAt: number | null;
  note: string;
  revision: string;
  gb: number;
  days: number;
  extraDays: number;
  usedBytes: number;
  expiresAt: string | null;
}
export interface EventSummary {
  managedPackage?: boolean;
  available?: boolean;
  expiresAt?: string | null;
  options?: EventOptions;
  id: number;
  slug: string;
  name: string;
  eventDate: string | null;
  isActive: boolean;
  retentionDays?: number;
  storageLimitBytes?: number;
  totalPhotos: number;
  pendingPhotos: number;
  guestCount: number;
  createdAt: string;
}

export interface Photo {
  challenge?: string;
  hearts?: number;
  id: number;
  key: string;
  url: string;
  originalName?: string | null;
  contentType?: string;
  mediaType?: MediaKind;
  fileSize?: number | null;
  guestName?: string | null;
  message?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  uploaded: string;
  eventId?: number;
  eventName?: string;
  eventSlug?: string;
}

export interface RecentPhoto {
  id: number;
  guest: string;
  event: string;
  eventSlug: string;
  status: Photo['status'];
  time: string;
  url: string;
  mediaType?: MediaKind;
  contentType?: string;
}

export interface Guest {
  id: number;
  eventId: number;
  name: string;
  email?: string | null;
  phone?: string | null;
  invited: boolean;
  notes?: string | null;
  createdAt: string;
}

export interface DashboardStats {
  totalEvents: number;
  activeEvents: number;
  totalPhotos: number;
  pendingPhotos: number;
  approvedPhotos: number;
  rejectedPhotos: number;
  storage: { usedGB: number; totalGB: number };
}

export interface Dashboard {
  stats: DashboardStats;
  recentPhotos: RecentPhoto[];
}
export interface EventPayload {
  options?: EventOptions;
  name: string;
  eventDate?: string | null;
  retentionDays?: number;
}
export interface GuestPayload {
  name: string;
  email?: string;
  phone?: string;
}

export function mediaKind(item: { mediaType?: MediaKind; contentType?: string }): MediaKind {
  if (item.mediaType) return item.mediaType;
  if (item.contentType?.startsWith('video/')) return 'video';
  if (item.contentType?.startsWith('audio/')) return 'audio';
  return 'photo';
}
