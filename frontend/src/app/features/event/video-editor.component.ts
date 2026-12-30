import { Component, EventEmitter, Input, OnDestroy, OnInit, Output } from '@angular/core';
import { MEDIA_LIMITS, needsConversion } from '../../core/upload.service';
import type { Conversion } from 'mediabunny';

@Component({
  selector: 'app-video-editor',
  standalone: true,
  templateUrl: './video-editor.component.html',
  styleUrl: './video-editor.component.scss',
})
export class VideoEditorComponent implements OnInit, OnDestroy {
  @Input({ required: true }) original!: File;
  @Input({ required: true }) file!: File;
  @Input() locked = false;
  @Output() changed = new EventEmitter<File>();
  @Output() expanded = new EventEmitter<boolean>();
  @Output() processing = new EventEmitter<boolean>();
  url = '';
  start = 0;
  end = 0;
  duration = 0;
  progress = 0;
  busy = false;
  error = '';
  private conversion?: Conversion;
  private cancelled = false;
  get convert() {
    return needsConversion(this.file);
  }
  get oversized() {
    return this.file.size > MEDIA_LIMITS.video;
  }
  get length() {
    return this.end - this.start;
  }
  get trimmed() {
    return this.start > 0 || this.end < this.duration;
  }
  ngOnInit() {
    this.url = URL.createObjectURL(this.original);
  }
  ngOnDestroy() {
    this.cancel();
    URL.revokeObjectURL(this.url);
  }
  closeEditor() {
    this.duration = 0;
    this.start = 0;
    this.error = '';
    this.expanded.emit(false);
  }
  cancel() {
    this.cancelled = true;
    void this.conversion?.cancel().catch(() => undefined);
  }
  async edit(render = false) {
    if (this.locked || this.busy) return;
    this.busy = true;
    this.processing.emit(true);
    this.error = '';
    this.progress = 0;
    this.cancelled = false;
    try {
      const lib = await import('mediabunny');
      if (this.cancelled) return;
      const input = new lib.Input({
        source: new lib.BlobSource(this.original),
        formats: lib.ALL_FORMATS,
      });
      try {
        if (!render) {
          const duration = await input.computeDuration();
          if (!Number.isFinite(duration) || duration <= 0) throw new Error();
          if (this.cancelled) return;
          this.duration = this.end = Math.ceil(duration * 10) / 10;
          this.expanded.emit(true);
          return;
        }
        if (!(
          this.start >= 0 &&
          this.length > 0 &&
          this.length <= 600 &&
          this.end <= this.duration
        ))
          return;
        const video = await input.getPrimaryVideoTrack();
        if (!video) throw new Error();
        const audio = await input.getPrimaryAudioTrack();
        const w = await video.getDisplayWidth(),
          h = await video.getDisplayHeight();
        const bitrate = Math.min(5000000, Math.floor((80 * 1024 ** 2 * 8) / this.length) - 160000);
        const scale = Math.min(1, (bitrate < 2500000 ? 1280 : 1920) / Math.max(w, h));
        const width = Math.max(2, 2 * Math.floor((w * scale) / 2)),
          height = Math.max(2, 2 * Math.floor((h * scale) / 2));
        const mp4 =
          (await lib.canEncodeVideo('avc', { width, height, bitrate })) &&
          (!audio || (await lib.canEncodeAudio('aac')));
        const target = new lib.BufferTarget();
        const output = new lib.Output({
          format: mp4 ? new lib.Mp4OutputFormat() : new lib.WebMOutputFormat(),
          target,
        });
        if (this.cancelled) return;
        const job = await lib.Conversion.init({
          input,
          output,
          tracks: 'primary',
          trim: { start: this.start, end: this.end },
          video: {
            codec: mp4 ? 'avc' : 'vp8',
            width,
            height,
            fit: 'contain',
            bitrate,
            forceTranscode: true,
          },
          audio: { codec: mp4 ? 'aac' : 'opus', bitrate: 128000 },
          showWarnings: false,
        });
        if (this.cancelled || !job.isValid || job.discardedTracks.length) throw new Error();
        this.conversion = job;
        job.onProgress = (p) => {
          this.progress = Math.round(p * 100);
        };
        await job.execute();
        if (this.cancelled) return;
        if (!target.buffer?.byteLength) throw new Error();
        if (target.buffer.byteLength > MEDIA_LIMITS.video) {
          this.error = 'Kopija još prelazi 90 MB. Odaberite kraći isječak.';
          return;
        }
        if (!this.convert && !this.trimmed && target.buffer.byteLength >= this.original.size) {
          this.error = 'Original je već manji od obrađene kopije. Možete ga poslati bez obrade.';
          return;
        }
        const ext = mp4 ? 'mp4' : 'webm';
        this.changed.emit(
          new File([target.buffer], 'uspomena-' + Date.now() + '.' + ext, { type: 'video/' + ext })
        );
        this.closeEditor();
      } finally {
        input.dispose();
      }
    } catch {
      if (!this.cancelled)
        this.error =
          'Obrada nije uspjela u ovom pregledniku. Spremite original pa ga skratite u aplikaciji Fotografije.';
    } finally {
      this.conversion = undefined;
      this.busy = false;
      this.processing.emit(false);
    }
  }
}
