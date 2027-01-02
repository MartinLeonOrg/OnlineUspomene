import {
  Component,
  Input,
  Output,
  EventEmitter,
  OnInit,
  AfterViewInit,
  ViewChild,
  ElementRef,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Organizer } from '../../core/models';

export const plans: Record<string, { label: string; amount: number; days: number; gb: number }> = {
  basic: { label: 'Osnovni', amount: 9.99, days: 30, gb: 5 },
  standard: { label: 'Standard', amount: 13.99, days: 90, gb: 10 },
  premium: { label: 'Premium', amount: 17.99, days: 90, gb: 20 },
  custom: { label: 'Po dogovoru', amount: 0, days: 30, gb: 5 },
};
@Component({
  selector: 'app-plan',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './plan.component.html',
  styleUrl: './plan.component.scss',
})
export class PlanComponent implements OnInit, AfterViewInit {
  @Input({ required: true }) user!: Organizer;
  @Input() busy = false;
  @Input() error = '';
  @Output() cancelled = new EventEmitter<void>();
  @Output() saved = new EventEmitter<unknown>();
  @ViewChild('modal') modal!: ElementRef<HTMLDialogElement>;
  draft!: Organizer;
  paid = false;
  price: number | null = null;
  ngOnInit() {
    this.draft = { ...this.user };
    this.price = this.user.priceCents == null ? null : this.user.priceCents / 100;
    this.paid = !!this.user.paidAt;
  }
  ngAfterViewInit() {
    this.modal.nativeElement.showModal();
  }
  choose(id: string) {
    this.draft.plan = id;
    if (id === 'custom') return;
    const p = plans[id];
    this.price = p.amount;
    this.draft.days = p.days;
    this.draft.gb = p.gb;
  }
  get paymentDate() {
    return this.user.paidAt ? new Date(this.user.paidAt * 1000).toLocaleDateString('hr-HR') : '';
  }
  get expiry() {
    if (!this.draft.days || !this.user.expiresAt) return '';
    const delta = this.draft.days + this.draft.extraDays - this.user.days - this.user.extraDays;
    const date = new Date(
      Date.parse(
        this.user.expiresAt.includes('T')
          ? this.user.expiresAt
          : this.user.expiresAt.replace(' ', 'T') + 'Z'
      ) +
        delta * 86400000
    );
    return date.toLocaleString('hr-HR', { dateStyle: 'medium', timeStyle: 'short' });
  }
  save() {
    const { plan, days, gb, extraDays, note, revision, eventId } = this.draft;
    if (this.busy || gb * 1073741824 < this.user.usedBytes) return;
    if (
      this.user.eventId &&
      ((!this.user.days && days > 0) || days + extraDays < this.user.days + this.user.extraDays) &&
      !confirm('Skratiti dostupnost galerije?')
    )
      return;
    this.saved.emit({
      plan,
      days,
      gb,
      extraDays,
      note,
      revision,
      eventId,
      paid: this.paid,
      priceCents: this.price === null ? null : Math.round(this.price * 100),
    });
  }
}
