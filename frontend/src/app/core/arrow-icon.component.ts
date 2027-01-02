import { Component, Input } from '@angular/core';

@Component({
  selector: 'app-arrow-icon',
  standalone: true,
  host: { 'aria-hidden': 'true' },
  template: `
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      focusable="false"
      aria-hidden="true"
    >
      @switch (direction) {
        @case ('up-right') {
          <path d="M7 17 17 7M7 7h10v10" />
        }
        @case ('left') {
          <path d="M19 12H5m7-7-7 7 7 7" />
        }
        @case ('down') {
          <path d="M12 5v14m-7-7 7 7 7-7" />
        }
        @default {
          <path d="M5 12h14m-7-7 7 7-7 7" />
        }
      }
    </svg>
  `,
  styles: [
    `
      :host {
        display: inline-flex;
        vertical-align: middle;
        width: 1.15em;
        height: 1.15em;
        flex: 0 0 auto;
        align-items: center;
        justify-content: center;
        margin-inline: 0.12em;
      }
      svg {
        display: block;
        width: 100%;
        height: 100%;
      }
    `,
  ],
})
export class ArrowIconComponent {
  @Input() direction: 'right' | 'left' | 'up-right' | 'down' = 'right';
}
