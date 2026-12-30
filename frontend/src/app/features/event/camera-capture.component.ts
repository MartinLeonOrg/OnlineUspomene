import { EventOptions, eventOptions } from '../../core/event-options';
import { collage } from './booth';
import { renderPhoto, orientedRatio, styles, ratios } from './photo-tools';
import {
  Component,
  ElementRef,
  EventEmitter,
  Input,
  NgZone,
  OnDestroy,
  Output,
  ViewChild,
  inject,
} from '@angular/core';
import { MEDIA_LIMITS, MAX_FILES } from '../../core/upload.service';

const controls = {
  zoom: 'Zum',
  exposureCompensation: 'Ekspozicija',
  contrast: 'Kontrast',
  saturation: 'Zasićenje',
  sharpness: 'Oštrina',
  brightness: 'Svjetlina senzora',
};
type Control = keyof typeof controls;
export type CaptureKind = 'photo' | 'video';
const MAX_SECONDS = 120;
const STOP_BYTES = MEDIA_LIMITS.video - 4 * 1024 ** 2;
const AUDIO_BITRATE = 128_000;

type StillCapture = new (track: MediaStreamTrack) => { takePhoto(): Promise<Blob> };

function videoRecorder(stream: MediaStream, player: HTMLVideoElement, mbps: number) {
  const appleMobile =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const sound = stream.getAudioTracks().length > 0;
  const level = Math.max(player.videoWidth, player.videoHeight) > 1920 ? '640034' : '42E02A';
  const h264 = 'video/mp4;codecs=avc1.' + level + (sound ? ',mp4a.40.2' : '');
  const vp8 = 'video/webm;codecs=vp8' + (sound ? ',opus' : '');
  const formats = appleMobile
    ? [h264, 'video/mp4', vp8, 'video/webm']
    : [h264, vp8, 'video/webm', 'video/mp4'];
  const bits = { videoBitsPerSecond: mbps * 1_000_000, audioBitsPerSecond: AUDIO_BITRATE };
  for (const mimeType of formats) {
    if (!MediaRecorder.isTypeSupported(mimeType) || !player.canPlayType(mimeType)) continue;
    try {
      return new MediaRecorder(stream, { mimeType, ...bits });
    } catch {
      // Reported support does not guarantee that the current device can encode it.
    }
  }
  throw new Error(
    'Preglednik nema podržan format snimanja. Snimite video običnom kamerom mobitela.'
  );
}

@Component({
  selector: 'app-camera-capture',
  standalone: true,
  templateUrl: './camera-capture.component.html',
  styleUrl: './camera-capture.component.scss',
})
export class CameraCaptureComponent implements OnDestroy {
  @Input({ required: true }) kind: CaptureKind = 'photo';
  @Input() options: EventOptions = eventOptions();
  @Input() caption = '';
  @Input() date = '';
  booth = false;
  shots: Blob[] = [];
  private hold?: ReturnType<typeof setTimeout>;
  private bursting = false;
  private skip = false;
  private pinch = 0;
  private initialZoom = 1;
  private touch?: { x: number; y: number };
  press(e: PointerEvent) {
    this.skip = false;
    if (
      !this.options.burst ||
      this.booth ||
      this.kind !== 'photo' ||
      this.busy ||
      !this.ready ||
      this.disabled ||
      !e.isPrimary ||
      e.button !== 0
    )
      return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.hold = setTimeout(() => {
      this.bursting = true;
      this.skip = true;
      void this.takePhoto();
    }, 450);
  }
  lift() {
    clearTimeout(this.hold);
    this.bursting = false;
  }
  trigger(e: MouseEvent) {
    if (this.skip && e.detail) {
      this.skip = false;
      return;
    }
    this.shoot();
  }
  touchStart(e: TouchEvent) {
    if (!this.options.gestures) return;
    const [a, b] = Array.from(e.touches);
    this.touch = b ? undefined : { x: a.clientX, y: a.clientY };
    if (b) {
      this.pinch = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      this.initialZoom = this.zoom;
    }
  }
  touchMove(e: TouchEvent) {
    if (!this.options.gestures) return;
    const [a, b] = Array.from(e.touches);
    if (this.touch && Math.hypot(a.clientX - this.touch.x, a.clientY - this.touch.y) > 10)
      this.touch = undefined;
    if (!b || !this.pinch || this.zoomLocked) return;
    const scale =
      (this.initialZoom * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) / this.pinch;
    const r = this.zoomRange;
    if (r)
      void this.adjust(
        'zoom',
        Math.min(r.max, Math.max(r.min, r.min + Math.round((scale - r.min) / r.step) * r.step))
      );
    else if (this.zoomSteps.length > 1)
      this.digitalZoom = Math.min(4, Math.max(1, Math.round(scale * 10) / 10));
  }
  async focus(e: TouchEvent) {
    const point = this.touch;
    this.touch = undefined;
    this.pinch = 0;
    const track = this.stream?.getVideoTracks()[0];
    if (!point || !track || this.quickBusy || e.touches.length) return;
    const caps = track.getCapabilities?.() as { pointsOfInterest?: unknown; focusMode?: string[] };
    if (!caps?.pointsOfInterest && !caps?.focusMode?.includes('single-shot')) {
      this.error = 'Fokus na dodir nije dostupan na ovoj kameri.';
      return;
    }
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = (point.x - box.left) / box.width,
      y = (point.y - box.top) / box.height;
    const p = {
      x: 0.5 + ((x - 0.5) * (this.mirror && this.facing === 'user' ? -1 : 1)) / this.digitalZoom,
      y: 0.5 + (y - 0.5) / this.digitalZoom,
    };
    try {
      await track.applyConstraints({
        ...track.getConstraints(),
        advanced: [
          {
            pointsOfInterest: [p],
            ...(caps.focusMode?.includes('single-shot') ? { focusMode: 'single-shot' } : {}),
          } as MediaTrackConstraintSet,
        ],
      });
      this.error = '';
    } catch {
      this.error = 'Ova kamera ne podržava odabranu točku fokusa.';
    }
  }
  @Input() count = 0;
  @Input() lastPhoto?: string;
  readonly maxFiles = MAX_FILES;
  reviewing = false;
  @Input() disabled = false;
  @Output() activeChange = new EventEmitter<boolean>();
  @Output() captured = new EventEmitter<File>();
  @ViewChild('viewfinder', { static: true }) private viewfinder!: ElementRef<HTMLVideoElement>;

  @ViewChild('studio', { static: true }) private studio!: ElementRef<HTMLDialogElement>;
  readonly styles = styles;
  readonly ratios = ratios;
  ratio = 0;
  style = 0;
  brightness = 100;
  saveMirror = false;
  paused = false;
  private elapsed = 0;
  private started = 0;
  get frameRatio() {
    return orientedRatio(this.aspect, this.kind === 'photo' ? this.ratio : 0);
  }
  get look() {
    if (this.kind !== 'photo') return 'none';
    return (
      (this.style ? styles[this.style].filter + ' ' : '') + 'brightness(' + this.brightness + '%)'
    );
  }
  get estimate() {
    return Math.min(
      MAX_SECONDS,
      Math.floor((STOP_BYTES * 8) / (this.mbps * 1e6 + (this.sound ? AUDIO_BITRATE : 0)))
    );
  }
  async preset(height: number, rate: number) {
    if (this.busy) return;
    this.mbps = rate;
    await this.videoSettings(height, 30);
  }
  pause() {
    const recorder = this.recorder;
    if (!recorder || this.finishing) return;
    if (recorder.state === 'recording') {
      recorder.pause();
      this.elapsed += Date.now() - this.started;
      this.paused = true;
    } else if (recorder.state === 'paused') {
      recorder.resume();
      this.started = Date.now();
      this.paused = false;
    }
  }
  mbps = 8;
  sound = true;
  bytes = 0;
  aspect = 1;
  fill = false;
  mirror = true;
  get remaining() {
    const rate = Math.max(this.mbps * 125000, this.bytes / Math.max(1, this.seconds));
    return Math.max(
      0,
      Math.min(MAX_SECONDS - this.seconds, Math.ceil((STOP_BYTES - this.bytes) / rate))
    );
  }
  get size() {
    return (this.bytes / 1024 ** 2).toFixed(1);
  }
  dismiss() {
    if (this.reviewing) {
      this.reviewing = false;
      return;
    }
    if (this.recording) this.stopVideo();
    else if (!this.takingPhoto) this.close();
  }
  private readonly zone = inject(NgZone);
  private stream?: MediaStream;
  private recorder?: MediaRecorder;
  private timer?: ReturnType<typeof setInterval>;
  private attempt = 0;
  active = false;
  opening = false;
  ready = false;
  takingPhoto = false;
  recording = false;
  finishing = false;
  facing: 'environment' | 'user' = 'environment';
  seconds = 0;
  resolution = '';
  error = '';
  readonly maxSeconds = MAX_SECONDS;

  settingsOpen = false;
  grid = false;
  delay = 0;
  countdown = 0;
  fps = 30;
  videoHeight = 1080;
  actualFps = 0;
  adjusting = false;
  torchAvailable = false;
  torch = false;
  ranges: {
    key: Control;
    label: string;
    min: number;
    max: number;
    step: number;
    value: number;
  }[] = [];
  private countdownTimer?: ReturnType<typeof setInterval>;
  digitalZoom = 1;
  private cropFrame = 0;
  private cropTrack?: MediaStreamTrack;
  actual4k = false;
  get quickBusy() {
    return (
      this.opening ||
      this.adjusting ||
      this.takingPhoto ||
      this.finishing ||
      this.countdown > 0 ||
      !this.ready
    );
  }
  get zoomRange() {
    return this.ranges.find((x) => x.key === 'zoom');
  }
  get zoomSteps() {
    const range = this.zoomRange;
    if (!range)
      return this.kind === 'photo' ||
        typeof HTMLCanvasElement.prototype.captureStream === 'function'
        ? [1, 2, 4]
        : [1];
    return [0.5, 1, 2, 4].filter(
      (z) =>
        z >= range.min &&
        z <= range.max &&
        Math.abs((z - range.min) / range.step - Math.round((z - range.min) / range.step)) < 0.001
    );
  }
  get zoom() {
    return this.zoomRange?.value ?? this.digitalZoom;
  }
  get zoomLocked() {
    return this.quickBusy || (!this.zoomRange && this.recording && !this.cropTrack);
  }
  selectZoom(value: number) {
    if (this.zoomLocked || !this.zoomSteps.includes(value)) return;
    if (this.zoomRange) void this.adjust('zoom', value);
    else this.digitalZoom = value;
  }
  private recordingSource(stream: MediaStream, video: HTMLVideoElement) {
    if (this.digitalZoom === 1) return stream;
    const canvas = document.createElement('canvas');
    const width = (canvas.width = 2 * Math.floor(video.videoWidth / 2));
    const height = (canvas.height = 2 * Math.floor(video.videoHeight / 2));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Zum nije dostupan');
    const draw = () => {
      const w = video.videoWidth / this.digitalZoom,
        h = video.videoHeight / this.digitalZoom;
      if (video.readyState >= 2 && w && h)
        ctx.drawImage(
          video,
          (video.videoWidth - w) / 2,
          (video.videoHeight - h) / 2,
          w,
          h,
          0,
          0,
          width,
          height
        );
      this.cropFrame = requestAnimationFrame(draw);
    };
    this.zone.runOutsideAngular(draw);
    this.cropTrack = canvas
      .captureStream(Math.min(this.actualFps || this.fps, this.fps))
      .getVideoTracks()[0];
    return new MediaStream([this.cropTrack, ...stream.getAudioTracks()]);
  }
  get busy() {
    return (
      this.opening || this.adjusting || this.recording || this.takingPhoto || this.countdown > 0
    );
  }
  private readSettings(track: MediaStreamTrack) {
    const caps = track.getCapabilities?.() as
      | ({ torch?: boolean } & Partial<
          Record<Control, { min: number; max: number; step?: number }>
        >)
      | undefined;
    const values = track.getSettings() as MediaTrackSettings & { torch?: boolean } & Partial<
        Record<Control, number>
      >;
    this.actualFps = Math.round(values.frameRate || 0);
    this.torchAvailable = caps?.torch === true;
    this.torch = !!values.torch;
    this.ranges = [];
    for (const key of Object.keys(controls) as Control[]) {
      const range = caps?.[key],
        value = values[key];
      if (range && typeof value === 'number' && range.max > range.min)
        this.ranges.push({
          key,
          label: controls[key],
          min: range.min,
          max: range.max,
          step: range.step || 0.1,
          value,
        });
    }
  }
  async adjust(key: 'torch' | Control, value: number | boolean) {
    const track = this.stream?.getVideoTracks()[0];
    if (!track || this.quickBusy) return;
    const attempt = this.attempt;
    this.adjusting = true;
    this.error = '';
    try {
      const current: Record<string, number | boolean> = {};
      for (const range of this.ranges) current[range.key] = range.value;
      if (this.torchAvailable) current['torch'] = this.torch;
      current[key] = value;
      await track.applyConstraints({
        ...track.getConstraints(),
        advanced: [current as MediaTrackConstraintSet],
      });
      if (attempt !== this.attempt) return;
      this.readSettings(track);
      const actual =
        key === 'torch' ? this.torch : this.ranges.find((item) => item.key === key)?.value;
      if (
        typeof actual === 'number' && typeof value === 'number'
          ? Math.abs(actual - value) > 0.01
          : actual !== value
      )
        this.error = 'Kamera nije prihvatila odabranu vrijednost.';
    } catch {
      if (attempt === this.attempt) this.error = 'Ova postavka trenutačno nije dostupna.';
    } finally {
      if (attempt === this.attempt) this.adjusting = false;
    }
  }
  shoot() {
    if (!this.ready || this.busy || this.disabled || this.reviewing) return;
    this.settingsOpen = false;
    const capture = () => (this.kind === 'video' ? this.startVideo() : void this.takePhoto());
    if (!this.delay && !this.booth) {
      capture();
      return;
    }
    this.countdown = this.delay || 3;
    this.countdownTimer = setInterval(() => {
      if (--this.countdown === 0) {
        clearInterval(this.countdownTimer);
        capture();
      }
    }, 1000);
  }
  async videoSettings(height: number, fps: number) {
    if (this.busy) return;
    if (height === 2160 && this.videoHeight !== 2160) {
      this.mbps = 24;
      fps = 30;
    } else if (height !== 2160 && this.mbps === 24) this.mbps = 12;
    this.videoHeight = height;
    this.fps = fps;
    await this.open();
  }
  updateResolution() {
    const video = this.viewfinder.nativeElement;
    if (!this.stream || !video.videoWidth || !video.videoHeight) return;
    this.ready = true;
    this.actual4k =
      Math.max(video.videoWidth, video.videoHeight) >= 3840 &&
      Math.min(video.videoWidth, video.videoHeight) >= 2160;
    this.aspect = video.videoWidth / video.videoHeight;
    this.resolution = video.videoWidth + ' × ' + video.videoHeight;
  }

  private release() {
    this.lift();
    this.shots = [];
    this.attempt++;
    clearInterval(this.countdownTimer);
    this.countdown = 0;
    this.adjusting = false;
    cancelAnimationFrame(this.cropFrame);
    this.cropTrack?.stop();
    this.cropTrack = undefined;
    this.digitalZoom = 1;
    this.actual4k = false;
    this.torch = false;
    this.torchAvailable = false;
    this.ranges = [];
    this.actualFps = 0;
    clearInterval(this.timer);
    this.timer = undefined;
    if (this.recorder) {
      this.recorder.ondataavailable = null;
      this.recorder.onstop = null;
      this.recorder.onerror = null;
      if (this.recorder.state !== 'inactive') this.recorder.stop();
    }
    this.recorder = undefined;
    this.stream?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    this.stream = undefined;
    const player = this.viewfinder?.nativeElement;
    if (player) {
      player.pause();
      player.srcObject = null;
    }
    this.opening = false;
    this.ready = false;
    this.recording = false;
    this.paused = false;
    this.finishing = false;
    this.takingPhoto = false;
    this.seconds = 0;
    this.resolution = '';
  }

  close() {
    this.release();
    this.studio.nativeElement.close();
    this.active = false;
    this.reviewing = false;
    this.settingsOpen = false;
    this.error = '';
    this.activeChange.emit(false);
  }

  ngOnDestroy() {
    this.release();
  }

  async open() {
    if (this.disabled || this.opening || this.recording || this.takingPhoto || this.finishing)
      return;
    this.release();
    this.error = '';
    if (
      !navigator.mediaDevices?.getUserMedia ||
      (this.kind === 'video' && typeof MediaRecorder === 'undefined')
    ) {
      this.error =
        'Kamera nije podržana u ovom pregledniku. Snimite običnom kamerom mobitela pa odaberite datoteku.';
      return;
    }
    if (!this.active) this.studio.nativeElement.showModal();
    this.active = true;
    this.activeChange.emit(true);
    this.opening = true;
    const attempt = this.attempt;
    try {
      const photo = this.kind === 'photo';
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: this.facing },
          width: { ideal: photo ? 3840 : Math.round((this.videoHeight * 16) / 9) },
          height: { ideal: photo ? 2160 : this.videoHeight },
          ...(photo ? {} : { frameRate: { ideal: this.fps, max: this.fps } }),
        },
        audio: !photo && this.sound,
      });
      if (attempt !== this.attempt) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      if (
        !stream.getVideoTracks().length ||
        (!photo && this.sound && !stream.getAudioTracks().length)
      )
        throw new Error('Kamera ili mikrofon nisu dostupni.');
      this.readSettings(stream.getVideoTracks()[0]);
      const actualFacing = stream.getVideoTracks()[0].getSettings().facingMode;
      if (actualFacing === 'user' || actualFacing === 'environment') this.facing = actualFacing;
      for (const track of stream.getTracks()) {
        track.onended = () =>
          this.zone.run(() => {
            if (attempt !== this.attempt) return;
            if (this.recording) {
              this.stopVideo();
              return;
            }
            this.close();
            this.error =
              'Kamera ili mikrofon su prekinuti. Pokušajte ponovno ili koristite običnu kameru.';
          });
      }
      const player = this.viewfinder.nativeElement;
      player.muted = true;
      player.srcObject = stream;
      await player.play();
      if (attempt !== this.attempt) return;
      this.updateResolution();
    } catch {
      if (attempt === this.attempt) {
        this.close();
        this.error =
          'Kamera ili mikrofon nisu dostupni. Dopustite pristup ili snimite običnom kamerom mobitela.';
      }
    } finally {
      if (attempt === this.attempt) this.opening = false;
    }
  }

  switchCamera() {
    if (!this.active || this.opening || this.recording || this.finishing || this.takingPhoto)
      return;
    this.facing = this.facing === 'environment' ? 'user' : 'environment';
    void this.open();
  }

  private acceptCapture(blob: Blob, name: string) {
    const type = blob.type.split(';')[0].trim().toLowerCase();
    const file = new File([blob], name, { type });
    if (
      this.kind === 'video' ||
      this.count + 1 >= MAX_FILES ||
      (!this.options.continuous && !this.bursting)
    )
      this.close();
    this.captured.emit(file);
  }

  async takePhoto() {
    if (!this.ready || this.kind !== 'photo' || this.disabled || this.takingPhoto) return;
    this.error = '';
    this.takingPhoto = true;
    const attempt = this.attempt;
    try {
      const Capture = (window as Window & { ImageCapture?: StillCapture }).ImageCapture;
      const track = this.stream?.getVideoTracks()[0];
      let blob: Blob | null = null;
      // Use the device's still-image capture when it is implemented, otherwise
      // retain the full actual camera stream dimensions (no thumbnail scaling).
      if (Capture && track) {
        try {
          const still = await new Capture(track).takePhoto();
          if (
            ['image/jpeg', 'image/png', 'image/webp'].includes(still.type) &&
            still.size <= MEDIA_LIMITS.photo
          )
            blob = still;
        } catch {
          /* the browser may advertise ImageCapture without supporting takePhoto */
        }
      }
      if (attempt !== this.attempt) return;
      const mirror = this.saveMirror && this.facing === 'user';
      if (
        !blob ||
        this.ratio ||
        this.style ||
        this.brightness !== 100 ||
        mirror ||
        this.digitalZoom !== 1
      )
        blob = await renderPhoto(
          this.viewfinder.nativeElement,
          blob,
          this.ratio,
          this.style,
          this.brightness,
          mirror,
          this.digitalZoom
        );
      if (attempt !== this.attempt) return;
      if (!blob?.size || blob.size > MEDIA_LIMITS.photo)
        throw new Error('Fotografija je prevelika ili nije spremljena.');
      if (this.booth) {
        this.shots.push(blob);
        if (this.shots.length < 3) {
          this.takingPhoto = false;
          this.shoot();
          return;
        }
        blob = await collage(this.shots, this.caption, this.date);
        this.shots = [];
        if (attempt !== this.attempt) return;
      }
      const extension =
        blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
      this.acceptCapture(blob, 'fotografija-' + Date.now() + '.' + extension);
      if (this.bursting && this.active) {
        setTimeout(() => {
          if (this.bursting && attempt === this.attempt) void this.takePhoto();
        }, 250);
      }
    } catch {
      this.lift();
      this.shots = [];
      if (attempt === this.attempt)
        this.error = 'Fotografija nije spremljena. Pokušajte ponovno ili koristite običnu kameru.';
    } finally {
      if (attempt === this.attempt) this.takingPhoto = false;
    }
  }

  startVideo() {
    if (!this.ready || !this.stream || this.kind !== 'video' || this.recording || this.disabled)
      return;
    this.error = '';
    const attempt = this.attempt;
    try {
      const recorder = videoRecorder(
        this.recordingSource(this.stream, this.viewfinder.nativeElement),
        this.viewfinder.nativeElement,
        this.mbps
      );
      this.recorder = recorder;
      const chunks: Blob[] = [];
      let bytes = 0;
      this.bytes = 0;
      recorder.ondataavailable = (event) => {
        if (attempt !== this.attempt || !event.data.size) return;
        bytes += event.data.size;
        chunks.push(event.data);
        this.zone.run(() => {
          this.bytes = bytes;
          if (bytes >= STOP_BYTES) this.stopVideo();
        });
      };
      recorder.onerror = () =>
        this.zone.run(() => {
          if (attempt !== this.attempt) return;
          this.close();
          this.error = 'Snimanje nije uspjelo. Snimite video običnom kamerom mobitela.';
        });
      recorder.onstop = () =>
        this.zone.run(() => {
          if (attempt !== this.attempt) return;
          const type = (chunks[0]?.type || recorder.mimeType || '')
            .split(';')[0]
            .trim()
            .toLowerCase();
          if (!bytes || !['video/mp4', 'video/webm'].includes(type)) {
            this.close();
            this.error = 'Video nije ispravno spremljen. Snimite ga običnom kamerom mobitela.';
            return;
          }
          const blob = new Blob(chunks, { type });
          this.acceptCapture(
            blob,
            'video-' + Date.now() + (type === 'video/mp4' ? '.mp4' : '.webm')
          );
        });
      recorder.start(1000);
      this.recording = true;
      this.seconds = 0;
      this.started = Date.now();
      this.elapsed = 0;
      this.paused = false;
      this.timer = setInterval(() => {
        if (this.paused) return;
        this.seconds = Math.min(
          MAX_SECONDS,
          Math.floor((this.elapsed + Date.now() - this.started) / 1000)
        );
        if (this.seconds >= MAX_SECONDS) this.stopVideo();
      }, 200);
    } catch {
      this.close();
      this.error =
        'Snimanje videa nije dostupno. Snimite ga običnom kamerom mobitela i učitajte original.';
    }
  }

  stopVideo() {
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.finishing = true;
      clearInterval(this.timer);
      this.recorder.stop();
    }
  }
}
