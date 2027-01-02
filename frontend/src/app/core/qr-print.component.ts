import { ArrowIconComponent } from './arrow-icon.component';
import { Component, Input } from '@angular/core';
import type { PrintFormat } from './qr-invitation';

@Component({
  selector: 'app-qr-print',
  standalone: true,
  imports: [ArrowIconComponent],
  template: ` <div class="print-actions">
    <label
      >Format za ispis
      <select [value]="format" [disabled]="busy" (change)="format = $any($event.target).value">
        <option value="poster">A4 · jedna pozivnica</option>
        <option value="cards">A4 · četiri kartice</option>
      </select>
    </label>
    <button type="button" [disabled]="busy || !link" (click)="download()">
      {{ busy ? 'Izrađujem PDF…' : 'Preuzmi pozivnice (PDF)' }}
      @if (!busy) {
        <app-arrow-icon direction="down" />
      }
    </button>
    @if (error) {
      <p role="alert">{{ error }}</p>
    }
  </div>`,
  styles: [
    `
      .print-actions {
        display: grid;
        gap: 8px;
        width: 100%;
        text-align: left;
      }
      label {
        display: grid;
        gap: 5px;
        font: 600 12px var(--sans);
      }
      select,
      button {
        width: 100%;
        padding: 12px;
        border: 1px solid #d5d8ca;
        border-radius: 12px;
        color: #183d32;
        background: #fffefa;
        font: 600 13px var(--sans);
      }
      button {
        background: #194b3d;
        color: #fff;
        cursor: pointer;
      }
      button:disabled {
        opacity: 0.55;
      }
      p {
        color: #9e3b2d;
        font-size: 12px;
      }
    `,
  ],
})
export class QrPrintComponent {
  @Input({ required: true }) name = '';
  @Input() date: string | null = null;
  @Input({ required: true }) link = '';
  format: PrintFormat = 'cards';
  busy = false;
  error = '';
  async download() {
    if (this.busy || !this.link) return;
    this.busy = true;
    this.error = '';
    try {
      const { invitationPdf } = await import('./qr-invitation');
      const blob = await invitationPdf(this.name, this.date, this.link, this.format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ReMoment-pozivnice-' + this.format + '.pdf';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      this.error = 'Izrada pozivnice nije uspjela. Pokušajte ponovno.';
    } finally {
      this.busy = false;
    }
  }
}
