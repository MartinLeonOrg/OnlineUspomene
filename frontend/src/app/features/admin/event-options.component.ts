import { UploadService } from '../../core/upload.service';
import { Component, Input, inject } from '@angular/core';
import { EventOptions, choices, Flag } from '../../core/event-options';
@Component({
  selector: 'app-event-options',
  standalone: true,
  templateUrl: './event-options.component.html',
  styleUrl: './event-options.component.scss',
})
export class EventOptionsComponent {
  @Input({ required: true }) o!: EventOptions;
  @Input() titleText = '';
  readonly presets = [
    {
      name: 'Vjenčanje',
      color: '#365744',
      font: 'romantic',
      message: 'Hvala što ste s nama! Pokažite nam kako je naš dan izgledao kroz vaše oči.',
    },
    {
      name: 'Rođendan',
      color: '#815137',
      font: 'modern',
      message: 'Torta, ples i osmijesi – podijelite najdraži trenutak s proslave!',
    },
    {
      name: 'Krštenje',
      color: '#324864',
      font: 'classic',
      message:
        'Hvala vam što ste dio ovog posebnog dana. Ostavite nam fotografiju za obiteljski album.',
    },
  ];
  private previous?: Pick<EventOptions, 'color' | 'font' | 'welcome'>;
  applyPreset(preset: (typeof this.presets)[number]) {
    const { color, font, welcome } = this.o;
    this.previous ??= { color, font, welcome };
    if (!welcome.trim() || this.presets.some((p) => p.message === welcome))
      this.o.welcome = preset.message;
    this.o.color = preset.color;
    this.o.font = preset.font;
  }
  get canUndo() {
    return !!this.previous;
  }
  undoPreset() {
    if (!this.previous) return;
    if (this.presets.some((p) => p.message === this.o.welcome))
      this.o.welcome = this.previous.welcome;
    this.o.color = this.previous.color;
    this.o.font = this.previous.font;
    this.previous = undefined;
  }
  readonly colors = [
    ['', 'Izvorna'],
    ['#365744', 'Maslina'],
    ['#883f55', 'Bordo'],
    ['#324864', 'Ponoćno plava'],
    ['#815137', 'Terakota'],
  ];
  readonly fonts = [
    ['', 'Izvorna'],
    ['classic', 'Klasična'],
    ['modern', 'Moderna'],
    ['romantic', 'Romantična'],
  ];
  private uploads = inject(UploadService);
  preparing = false;
  photoError = '';
  get coverUrl() {
    return this.o.cover;
  }
  async pick(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.preparing) return;
    this.preparing = true;
    this.photoError = '';
    let url = '';
    try {
      const photo = await this.uploads.normalize(file);
      url = URL.createObjectURL(photo);
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error();
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.91, 0.82, 0.7, 0.55]) {
        const data = canvas.toDataURL('image/jpeg', quality);
        if (data.startsWith('data:image/jpeg;base64,') && data.length <= 2097175) {
          this.o.cover = data;
          return;
        }
      }
      throw new Error();
    } catch {
      this.photoError =
        'Fotografiju nije moguće pripremiti. Odaberite JPG, PNG, WebP ili HEIC do 25 MB.';
    } finally {
      if (url) URL.revokeObjectURL(url);
      this.preparing = false;
    }
  }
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
      this.preparing ||
      (!this.o.photos && !this.o.video && !this.o.gallery && !this.o.book) ||
      (this.o.photos && this.o.tasks && (!this.o.challenges.length || !!this.draft.trim()))
    );
  }
}
