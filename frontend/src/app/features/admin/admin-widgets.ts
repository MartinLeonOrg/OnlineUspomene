import { eventOptions } from '../../core/event-options';
import { EventOptionsComponent } from './event-options.component';
import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges } from '@angular/core';
import QRCode from 'qrcode';
import {
  EventSummary,
  EventPayload,
  Guest,
  GuestPayload,
  Photo,
  mediaKind,
} from '../../core/models';
import { guestEventUrl } from '../../core/api.service';

const hostStyle = ':host { display: contents; }';

@Component({
  selector: 'app-stat-card',
  standalone: true,
  templateUrl: './stat-card.component.html',
  styles: [hostStyle],
})
export class StatCardComponent {
  @Input({ required: true }) title = '';
  @Input({ required: true }) value: string | number = '';
  @Input() description = '';
  @Input() icon = '';
}

@Component({
  selector: 'app-events-table',
  standalone: true,
  templateUrl: './events-table.component.html',
  styles: [hostStyle],
})
export class EventsTableComponent {
  @Input({ required: true }) events: EventSummary[] = [];
  @Output() qr = new EventEmitter<EventSummary>();
  @Output() toggleActive = new EventEmitter<EventSummary>();
  @Output() edit = new EventEmitter<EventSummary>();
  @Output() delete = new EventEmitter<EventSummary>();
  onQR(event: EventSummary) {
    this.qr.emit(event);
  }
  onToggleActive(event: EventSummary) {
    this.toggleActive.emit(event);
  }
  onEdit(event: EventSummary) {
    this.edit.emit(event);
  }
  onDelete(event: EventSummary) {
    this.delete.emit(event);
  }
}

@Component({
  selector: 'app-guests-panel',
  standalone: true,
  templateUrl: './guests-panel.component.html',
  styles: [hostStyle],
})
export class GuestsPanelComponent {
  @Input({ required: true }) guests: Guest[] = [];
  @Input() busy = false;
  @Output() add = new EventEmitter<GuestPayload>();
  @Output() delete = new EventEmitter<number>();
  name = '';
  email = '';
  phone = '';
  submit(e: Event) {
    e.preventDefault();
    if (!this.name.trim() || this.busy) return;
    this.add.emit({
      name: this.name.trim(),
      email: this.email.trim() || undefined,
      phone: this.phone.trim() || undefined,
    });
    this.name = '';
    this.email = '';
    this.phone = '';
  }
  onDelete(id: number) {
    if (!this.busy) this.delete.emit(id);
  }
}

interface PhotoFolder {
  eventId: number | string;
  eventName: string;
  photos: Photo[];
}

@Component({
  selector: 'app-photo-folders',
  standalone: true,
  templateUrl: './photo-folders.component.html',
  styles: [hostStyle],
})
export class PhotoFoldersComponent implements OnChanges {
  readonly mediaKind = mediaKind;
  @Input({ required: true }) photos: Photo[] = [];
  @Output() delete = new EventEmitter<number>();
  folders: PhotoFolder[] = [];
  expanded = new Set<number | string>();
  ngOnChanges() {
    const map = new Map<number | string, PhotoFolder>();
    for (const photo of this.photos) {
      const key = photo.eventId ?? 'bez-dogadaja';
      if (!map.has(key))
        map.set(key, {
          eventId: key,
          eventName: photo.eventName || 'Bez događaja',
          photos: [],
        });
      map.get(key)!.photos.push(photo);
    }
    this.folders = Array.from(map.values()).sort((a, b) => b.photos.length - a.photos.length);
  }
  toggle(id: number | string) {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
  }
  onDelete(id: number) {
    this.delete.emit(id);
  }
}

@Component({
  selector: 'app-new-event-modal',
  imports: [EventOptionsComponent],
  standalone: true,
  templateUrl: './new-event-modal.component.html',
  styles: [hostStyle],
})
export class NewEventModalComponent {
  @Input() owner: import('../../core/models').Organizer | null = null;
  @Input() error = '';
  @Input() saving = false;
  @Output() dismissed = new EventEmitter<void>();
  @Output() create = new EventEmitter<EventPayload>();
  name = '';
  eventDate = '';
  options = eventOptions();
  retentionDays = 30;
  submit(e: Event) {
    e.preventDefault();
    if (!this.name.trim() || this.saving) return;
    this.create.emit({
      name: this.name.trim(),
      eventDate: this.eventDate || undefined,
      retentionDays: this.retentionDays,
      options: this.options,
    });
  }
  onClose() {
    if (!this.saving) this.dismissed.emit();
  }
}

@Component({
  selector: 'app-edit-event-modal',
  imports: [EventOptionsComponent],
  standalone: true,
  templateUrl: './edit-event-modal.component.html',
  styles: [hostStyle],
})
export class EditEventModalComponent implements OnChanges {
  @Input({ required: true }) event!: EventSummary;
  @Input() saving = false;
  @Output() dismissed = new EventEmitter<void>();
  @Output() save = new EventEmitter<{ id: number; payload: EventPayload }>();
  name = '';
  eventDate = '';
  options = eventOptions();
  retentionDays = 0;
  guestEventUrl = guestEventUrl;
  ngOnChanges(changes: SimpleChanges) {
    if (changes['event']) {
      this.name = this.event.name || '';
      this.eventDate = this.event.eventDate || '';
      this.options = eventOptions(this.event.options);
      this.retentionDays = this.event.retentionDays ?? 0;
    }
  }
  submit(e: Event) {
    e.preventDefault();
    if (!this.name.trim() || this.saving) return;
    this.save.emit({
      id: this.event.id,
      payload: {
        name: this.name.trim(),
        eventDate: this.eventDate || null,
        retentionDays: this.event.managedPackage ? undefined : this.retentionDays,
        options: this.options,
      },
    });
  }
  onClose() {
    if (!this.saving) this.dismissed.emit();
  }
}

@Component({
  selector: 'app-qr-card',
  standalone: true,
  templateUrl: './qr-card.component.html',
  styles: [hostStyle],
})
export class QrCardComponent implements OnChanges {
  @Input({ required: true }) event!: EventSummary;
  @Output() open = new EventEmitter<void>();
  qrDataUrl = '';
  link = '';
  async ngOnChanges() {
    const link = guestEventUrl(this.event.slug);
    this.link = link;
    this.qrDataUrl = '';
    try {
      const url = await QRCode.toDataURL(link, { margin: 1, width: 160 });
      if (this.link === link) this.qrDataUrl = url;
    } catch (error) {
      console.error(error);
    }
  }
  onOpen() {
    this.open.emit();
  }
  async copyLink() {
    try {
      await navigator.clipboard.writeText(this.link);
    } catch {
      alert('Kopiranje nije uspjelo. Otvorite QR za link.');
    }
  }
}

@Component({
  selector: 'app-qr-modal',
  standalone: true,
  templateUrl: './qr-modal.component.html',
  styles: [hostStyle],
})
export class QrModalComponent implements OnChanges {
  @Input({ required: true }) event!: EventSummary;
  @Input({ required: true }) link = '';
  @Input() busy = false;
  @Output() dismissed = new EventEmitter<void>();
  @Output() regenerate = new EventEmitter<void>();
  @Output() toggleActive = new EventEmitter<void>();
  qrDataUrl = '';
  copied = false;
  async ngOnChanges(changes: SimpleChanges) {
    if (!changes['link']) return;
    const link = this.link;
    this.qrDataUrl = '';
    try {
      const url = await QRCode.toDataURL(link, { margin: 1, width: 280 });
      if (this.link === link) this.qrDataUrl = url;
    } catch (error) {
      console.error(error);
    }
  }
  async copyLink() {
    try {
      await navigator.clipboard.writeText(this.link);
      this.copied = true;
      setTimeout(() => (this.copied = false), 1500);
    } catch {
      alert('Kopiranje nije uspjelo. Označite i kopirajte link ručno.');
    }
  }
  private download(url: string, name: string) {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
  }
  downloadPng() {
    if (this.qrDataUrl) this.download(this.qrDataUrl, 'qr-' + this.event.slug + '.png');
  }
  async downloadSvg() {
    try {
      const svg = await QRCode.toString(this.link, { type: 'svg', margin: 1 });
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      this.download(url, 'qr-' + this.event.slug + '.svg');
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.error(error);
      alert('Preuzimanje SVG koda nije uspjelo.');
    }
  }
  print() {
    window.print();
  }
  onClose() {
    this.dismissed.emit();
  }
  onRegenerate() {
    if (!this.busy && confirm('Generirati novi link? Stari QR kod više neće otvarati događaj.'))
      this.regenerate.emit();
  }
  onToggleActive() {
    if (!this.busy) this.toggleActive.emit();
  }
}
