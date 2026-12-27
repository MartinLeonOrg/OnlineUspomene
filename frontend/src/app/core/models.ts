export interface PublicEvent {
  id: number;
  slug: string;
  name: string;
  eventDate: string | null;
  active: boolean;
  retentionDays?: number;
  storageLimitBytes?: number;
}

export interface EventSummary {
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
  id: number;
  key: string;
  url: string;
  originalName?: string | null;
  contentType?: string;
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
  name: string;
  eventDate?: string | null;
  retentionDays?: number;
}
export interface GuestPayload {
  name: string;
  email?: string;
  phone?: string;
}
