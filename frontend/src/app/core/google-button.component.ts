/// <reference types="google.accounts" />
import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  NgZone,
  Output,
  ViewChild,
  inject,
} from '@angular/core';
import { environment } from '../../environments/environment';

@Component({
  selector: 'app-google-button',
  standalone: true,
  template: `<div #slot></div>
    @if (message) {
      <p role="status">{{ message }}</p>
    }`,
  styles: [
    ':host{display:block;min-width:0}div{min-height:42px;display:flex;justify-content:center}p{font-size:14px}',
  ],
})
export class GoogleButtonComponent implements AfterViewInit {
  @Input() admin = false;
  @Output() credential = new EventEmitter<string>();
  @ViewChild('slot') slot!: ElementRef<HTMLElement>;
  private zone = inject(NgZone);
  message = 'Učitavanje Google prijave…';
  async ngAfterViewInit() {
    const el = this.slot.nativeElement;
    try {
      for (let i = 0; i < 60 && typeof google === 'undefined'; i++)
        await new Promise((resolve) => setTimeout(resolve, 150));
      if (!el.isConnected) return;
      if (typeof google === 'undefined' || !google.accounts?.id) throw new Error();
      let nonce: string | undefined;
      if (this.admin) {
        const r = await fetch(environment.workerUrl + '/account/admin-nonce', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          redirect: 'error',
        });
        if (!r.ok) throw new Error();
        nonce = (await r.json()).nonce;
        if (!nonce) throw new Error();
      }
      if (!el.isConnected) return;
      google.accounts.id.initialize({
        client_id: environment.googleClientId,
        nonce,
        auto_select: false,
        callback: (r) => {
          if (el.isConnected && r.credential)
            this.zone.run(() => this.credential.emit(r.credential));
        },
      });
      google.accounts.id.renderButton(el, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'continue_with',
        locale: 'hr',
        width: Math.min(el.clientWidth || 260, 400),
      });
      this.message = '';
    } catch {
      this.message = 'Google prijava nije dostupna. Osvježite stranicu.';
    }
  }
}
