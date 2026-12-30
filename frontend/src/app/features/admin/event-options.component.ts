import { Component, Input } from '@angular/core';
import { EventOptions, choices, Flag } from '../../core/event-options';
@Component({
  selector: 'app-event-options',
  standalone: true,
  templateUrl: './event-options.component.html',
  styleUrl: './event-options.component.scss',
})
export class EventOptionsComponent {
  @Input({ required: true }) o!: EventOptions;
  readonly choices = choices;
  readonly groups: { name: string; keys: Flag[] }[] = [
    { name: 'Što gosti mogu raditi?', keys: ['photos', 'video', 'gallery', 'book'] },
    { name: 'Snimanje', keys: ['camera', 'continuous', 'burst', 'gestures', 'booth', 'tasks'] },
    { name: 'U galeriji', keys: ['hearts', 'filter', 'refresh', 'zip', 'slideshow'] },
  ];
  readonly suggestions = [
    'Fotografiraj mladence',
    'Uhvati najbolji ples',
    'Napravi selfie s kumom',
    'Pronađi najljepši osmijeh',
    'Snimi zdravicu za svojim stolom',
    'Fotografiraj detalj koji drugi nisu primijetili',
  ];
  draft = '';
  visible(k: Flag) {
    if (['hearts', 'filter', 'refresh', 'zip', 'slideshow'].includes(k)) return this.o.gallery;
    if (k === 'camera') return this.o.photos || this.o.video;
    if (k === 'tasks') return this.o.photos;
    if (k === 'gestures') return this.o.camera && (this.o.photos || this.o.video);
    if (['continuous', 'burst', 'booth'].includes(k)) return this.o.camera && this.o.photos;
    return true;
  }
  toggle(t: string) {
    t = t.trim();
    if (!t) return;
    const i = this.o.challenges.indexOf(t);
    if (i >= 0) this.o.challenges.splice(i, 1);
    else if (this.o.challenges.length < 15) this.o.challenges.push(t);
  }
  add() {
    if (!this.o.challenges.includes(this.draft.trim())) this.toggle(this.draft);
    this.draft = '';
  }
  get invalid() {
    return (
      (!this.o.photos && !this.o.video && !this.o.gallery && !this.o.book) ||
      (this.o.photos && this.o.tasks && (!this.o.challenges.length || !!this.draft.trim()))
    );
  }
}
