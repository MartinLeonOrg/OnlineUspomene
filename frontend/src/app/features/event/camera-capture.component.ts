import { EventOptions, eventOptions } from '../../core/event-options';
import { collage } from './booth';
import { renderPhoto, styles, ratios } from './photo-tools';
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

type StillCapture = new (track: MediaStreamTrack) => {
  takePhoto(): Promise<Blob>;
};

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
  const bits = {
    videoBitsPerSecond: mbps * 1_000_000,
    audioBitsPerSecond: AUDIO_BITRATE,
  };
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
  focusMarker?: { x: number; y: number };
  private focusTimer?: ReturnType<typeof setTimeout>;
  focusStatus: 'unknown' | 'unsupported' | 'unconfirmed' | 'verified' = 'unknown';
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
    const [a, b] = Array.from(e.touches);
    if (!a) return;
    this.touch = b ? undefined : { x: a.clientX, y: a.clientY };
    if (b && this.options.gestures) {
      this.pinch = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      this.initialZoom = this.zoom;
    }
  }
  touchMove(e: TouchEvent) {
    const [a, b] = Array.from(e.touches);
    if (!a) return;
    if (this.touch && Math.hypot(a.clientX - this.touch.x, a.clientY - this.touch.y) > 10)
      this.touch = undefined;
    if (!this.options.gestures || !b || !this.pinch || this.zoomLocked) return;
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
  cancelTouch() {
    this.touch = undefined;
    this.pinch = 0;
  }
  async focus(e: TouchEvent) {
    const point = this.touch;
    this.touch = undefined;
    this.pinch = 0;
    if (!point || e.touches.length) return;
    await this.focusAt(point, e.currentTarget as HTMLElement);
  }
  mouseFocus(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button === 0)
      void this.focusAt({ x: e.clientX, y: e.clientY }, e.currentTarget as HTMLElement);
  }
  private async focusAt(point: { x: number; y: number }, target: HTMLElement) {
    const track = this.stream?.getVideoTracks()[0];
    const video = this.viewfinder.nativeElement;
    if (!track || this.quickBusy || !video.videoWidth || !video.videoHeight) return;
    const box = target.getBoundingClientRect();
    const scale =
      Math.max(box.width / video.videoWidth, box.height / video.videoHeight) * this.digitalZoom;
    const x = point.x - box.left,
      y = point.y - box.top;
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    const p = {
      x: clamp(
        0.5 +
          ((x - box.width / 2) / (video.videoWidth * scale)) *
            (this.mirror && this.facing === 'user' ? -1 : 1)
      ),
      y: clamp(0.5 + (y - box.height / 2) / (video.videoHeight * scale)),
    };
    const modes = (track.getCapabilities?.() as { focusMode?: string[] })?.focusMode || [];
    const current = track.getConstraints();
    const attempt = this.attempt;
    this.adjusting = true;
    try {
      await track.applyConstraints({
        ...current,
        advanced: [
          ...(current.advanced || []).filter(
            (c) => !('pointsOfInterest' in c) && !('focusMode' in c)
          ),
          {
            pointsOfInterest: [p],
            ...(modes.includes('single-shot')
              ? { focusMode: 'single-shot' }
              : modes.includes('continuous')
                ? { focusMode: 'continuous' }
                : {}),
          } as MediaTrackConstraintSet,
        ],
      });
      if (attempt !== this.attempt) return;
      const points = (
        track.getSettings() as MediaTrackSettings & {
          pointsOfInterest?: { x: number; y: number }[];
        }
      ).pointsOfInterest;
      const verified = points?.some(
        (q) => Math.abs(q.x - p.x) < 0.05 && Math.abs(q.y - p.y) < 0.05
      );
      const caps = track.getCapabilities?.() as { pointsOfInterest?: unknown } | undefined;
      const support = navigator.mediaDevices.getSupportedConstraints?.() as
        { pointsOfInterest?: boolean } | undefined;
      if (verified) {
        this.focusStatus = 'verified';
        this.focusMarker = { x, y };
        clearTimeout(this.focusTimer);
        this.focusTimer = setTimeout(() => (this.focusMarker = undefined), 900);
        this.error = '';
      } else {
        this.focusStatus =
          caps?.pointsOfInterest || support?.pointsOfInterest ? 'unconfirmed' : 'unsupported';
        this.error =
          this.focusStatus === 'unconfirmed'
            ? 'Preglednik ne potvrđuje točku fokusa; kamera koristi vlastiti fokus.'
            : 'Preglednik ne omogućuje precizan fokus na dodir. Koristi se fokus kamere.';
      }
    } catch {
      if (attempt === this.attempt) {
        this.focusStatus = 'unsupported';
        this.error = 'Fokus na dodir nije podržan u ovom načinu rada.';
      }
    } finally {
      if (attempt === this.attempt) this.adjusting = false;
    }
  }
  @Input() count = 0;
  @Input() lastPhoto?: string;
  readonly maxFiles = MAX_FILES;
  reviewing = false;
  @Input() disabled = false;
  @Output() activeChange = new EventEmitter<boolean>();
  @Output() captured = new EventEmitter<File>();
  @Output() captureNotice = new EventEmitter<string>();
  @ViewChild('viewfinder', { static: true })
  private viewfinder!: ElementRef<HTMLVideoElement>;

  @ViewChild('studio', { static: true })
  private studio!: ElementRef<HTMLDialogElement>;
  readonly styles = styles;
  readonly ratios = ratios;
  ratio = 0;
  style = 0;
  brightness = 100;
  saveMirror = false;
  paused = false;
  private elapsed = 0;
  private started = 0;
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
    if (await this.videoSettings(height, 30)) this.mbps = rate;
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
  private requestedFps = 30;
  actualWidth = 0;
  actualHeight = 0;
  private unavailableModes = new Set<string>();
  private modeKey(h: number, f: number) {
    return h + '/' + f;
  }
  modeAvailable(h: number, f: number) {
    // Capabilities for a running track can describe only that camera configuration.
    // Do not blacklist a resolution/FPS until a fresh request has actually failed.
    return !this.unavailableModes.has(this.modeKey(h, f));
  }
  resolutionAvailable(h: number) {
    return this.modeAvailable(h, this.fps >= 59 ? 60 : 30) || this.modeAvailable(h, 30);
  }
  async selectResolution(h: number) {
    const preferred = this.fps >= 59 ? 60 : 30;
    const fps = this.modeAvailable(h, preferred) ? preferred : 30;
    if ((await this.videoSettings(h, fps)) && fps !== preferred)
      this.error =
        preferred + ' fps nije dostupno za ovu rezoluciju. Odabrano: ' + this.actualModeLabel + '.';
  }
  private matchesMode(h: number, f: number) {
    return (
      Math.min(this.actualWidth, this.actualHeight) >= h &&
      Math.max(this.actualWidth, this.actualHeight) >= Math.round((h * 16) / 9) &&
      this.actualFps > 0 &&
      Math.abs(this.actualFps - f) <= 1
    );
  }
  resolutionSelected(h: number) {
    return (
      Math.min(this.actualWidth, this.actualHeight) === h &&
      Math.max(this.actualWidth, this.actualHeight) >= Math.round((h * 16) / 9)
    );
  }
  get actualModeLabel() {
    return (
      this.resolution +
      (this.actualFps ? ' · ' + this.actualFps + ' fps (kamera)' : ' · fps nepoznat')
    );
  }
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
      this.opening ||
      this.adjusting ||
      this.recording ||
      this.finishing ||
      this.takingPhoto ||
      this.countdown > 0
    );
  }
  private readSettings(track: MediaStreamTrack) {
    const caps = track.getCapabilities?.() as
      | ({ torch?: boolean } & Partial<
          Record<Control, { min: number; max: number; step?: number }>
        >)
      | undefined;
    const values = track.getSettings() as MediaTrackSettings & {
      torch?: boolean;
    } & Partial<Record<Control, number>>;
    this.actualFps = Math.round(values.frameRate || 0);
    this.actualWidth = values.width || 0;
    this.actualHeight = values.height || 0;
    if (this.kind === 'video') {
      if (this.actualWidth && this.actualHeight)
        this.videoHeight = Math.min(this.actualWidth, this.actualHeight);
      if (this.actualFps) this.fps = this.actualFps;
    }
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
    if (this.busy || !this.stream || !this.modeAvailable(height, fps)) return false;
    const oldHeight = this.videoHeight;
    const oldFps = this.fps;
    const oldRate = this.mbps;
    if (this.matchesMode(height, fps) && oldHeight === height && oldFps === fps) return true;
    // Some mobile implementations expose high resolution only in getUserMedia,
    // not by applying exact constraints to an already-open 1080p track.
    this.videoHeight = height;
    this.fps = fps;
    await this.open(true);
    if (!this.active) return false;
    if (!this.ready) {
      // Permission or another temporary failure doesn't prove a mode is unsupported.
      this.videoHeight = oldHeight;
      this.fps = oldFps;
      this.mbps = oldRate;
      await this.open();
      if (this.active && this.ready)
        this.error =
          'Traženi način nije se mogao otvoriti. Vraćene su prethodne postavke: ' +
          this.actualModeLabel +
          '.';
      return false;
    }
    if (this.matchesMode(height, fps) || (!this.actualFps && this.resolutionSelected(height))) {
      if (!this.actualFps)
        this.error =
          'Preglednik ne prijavljuje FPS kamere. Za 60 fps stvarni FPS bit će provjeren nakon snimanja.';
      if (height === 2160 && oldHeight !== 2160) this.mbps = 24;
      else if (height !== 2160 && oldRate === 24) this.mbps = 12;
      return true;
    }
    const unavailable = this.actualFps > 0 || !this.resolutionSelected(height);
    if (unavailable) this.unavailableModes.add(this.modeKey(height, fps));
    // Keep the last working quality instead of silently degrading from 4K/30 to 1080p/30.
    if (!this.matchesMode(oldHeight, oldFps) && (oldHeight !== height || oldFps !== fps)) {
      this.videoHeight = oldHeight;
      this.fps = oldFps;
      this.mbps = oldRate;
      await this.open();
      if (!this.active || !this.ready) return false;
    }
    this.error =
      (height === 2160 ? '4K' : height + 'p') +
      ' / ' +
      fps +
      (unavailable
        ? ' fps nije dostupno na ovoj kameri u pregledniku.'
        : ' fps nije potvrđeno u pregledniku.') +
      ' Stvarno: ' +
      this.actualModeLabel +
      '.';
    return false;
  }
  updateResolution() {
    const video = this.viewfinder.nativeElement;
    if (!this.stream || !video.videoWidth || !video.videoHeight) return;
    this.ready = true;
    this.actual4k =
      Math.max(video.videoWidth, video.videoHeight) >= 3840 &&
      Math.min(video.videoWidth, video.videoHeight) >= 2160;
    this.resolution = video.videoWidth + ' × ' + video.videoHeight;
    this.actualWidth = video.videoWidth;
    this.actualHeight = video.videoHeight;
    if (this.kind === 'video') this.videoHeight = Math.min(this.actualWidth, this.actualHeight);
  }

  private release() {
    this.lift();
    clearTimeout(this.focusTimer);
    this.focusMarker = undefined;
    this.focusStatus = 'unknown';
    this.touch = undefined;
    this.pinch = 0;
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
    this.actualWidth = this.actualHeight = 0;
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
    this.unavailableModes.clear();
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

  async open(keepOpenOnFailure = false) {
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
      const requested = this.fps;
      this.requestedFps = requested;
      const video: MediaTrackConstraints = {
        facingMode: { ideal: this.facing },
        width: { ideal: photo ? 3840 : Math.round((this.videoHeight * 16) / 9) },
        height: { ideal: photo ? 2160 : this.videoHeight },
        // A mere ideal 60 may be satisfied with 30 even on a capable phone.
        // Require nominal 60 (including 59.94) on the first attempt.
        ...(photo
          ? {}
          : {
              frameRate:
                requested >= 59
                  ? { min: 59, ideal: 60, max: 61 }
                  : { ideal: requested, max: requested },
            }),
      };
      const audio = !photo && this.sound;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio });
      } catch (error) {
        if (attempt !== this.attempt) return;
        // A browser may reject a mandatory range but still negotiate the same
        // quality as a preference. Always check the delivered settings below.
        if (
          photo ||
          requested < 59 ||
          typeof error !== 'object' ||
          !error ||
          !('name' in error) ||
          !['OverconstrainedError', 'NotSupportedError'].includes(String(error.name))
        )
          throw error;
        stream = await navigator.mediaDevices.getUserMedia({
          video: { ...video, frameRate: { ideal: 60, max: 61 } },
          audio,
        });
      }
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
        if (keepOpenOnFailure) this.release();
        else this.close();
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
    this.unavailableModes.clear();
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
      const targetFps = Math.max(this.actualFps, this.requestedFps);
      const target4k = this.actual4k;
      recorder.onstop = () =>
        void this.zone.run(async () => {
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
          let notice = '';
          if (targetFps >= 59 || target4k) {
            try {
              const lib = await import('mediabunny');
              const input = new lib.Input({
                source: new lib.BlobSource(blob),
                formats: lib.ALL_FORMATS,
              });
              try {
                const video = await input.getPrimaryVideoTrack();
                if (!video) throw new Error();
                const stats = await video.computePacketStats();
                const w = await video.getDisplayWidth(),
                  h = await video.getDisplayHeight();
                const rate = Math.round(stats.averagePacketRate);
                if (!Number.isFinite(rate) || stats.packetCount < 2) throw new Error();
                notice = 'Spremljeni video: ' + w + ' × ' + h + ' · oko ' + rate + ' fps.';
                if (
                  (targetFps >= 59 && rate < 55) ||
                  (target4k && (Math.min(w, h) < 2160 || Math.max(w, h) < 3840))
                )
                  notice +=
                    ' Uređaj ili preglednik nije zadržao odabranu kvalitetu. Za punu kvalitetu koristite običnu kameru mobitela.';
              } finally {
                input.dispose();
              }
            } catch {
              notice = 'Video je spremljen, ali preglednik ne može potvrditi stvarni FPS snimke.';
            }
          }
          if (attempt !== this.attempt) return;
          this.acceptCapture(
            blob,
            'video-' + Date.now() + (type === 'video/mp4' ? '.mp4' : '.webm')
          );
          if (notice) this.captureNotice.emit(notice);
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
