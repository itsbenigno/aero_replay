import { GlobeFlightViewer } from './globeViewer';

export interface RecordingOptions {
  startSec: number;
  endSec: number;
  fps: number;
  speedMultiplier: number;
  includeHudStamp: boolean;
  filenamePrefix: string;
}

export interface RecordingCallbacks {
  onProgress?: (currentSec: number, startSec: number, endSec: number) => void;
  onComplete?: (filename: string, sizeBytes: number) => void;
  onError?: (message: string) => void;
}

function formatTag(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}m${String(r).padStart(2, '0')}s`;
}

function formatStamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function pickSupportedMimeType(): { mimeType: string; ext: string } {
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', ext: 'webm' };
}

export class VideoRecorder {
  private viewer: GlobeFlightViewer;
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private active = false;
  private rafId: number | null = null;
  private compositeCanvas: HTMLCanvasElement | null = null;
  private compositeCtx: CanvasRenderingContext2D | null = null;

  private prevSpeed = 2;
  private prevPlaying = true;
  private currentOptions: RecordingOptions | null = null;
  private currentCallbacks: RecordingCallbacks | null = null;
  private chosenExt = 'webm';

  constructor(viewer: GlobeFlightViewer) {
    this.viewer = viewer;
  }

  public isRecording(): boolean {
    return this.active;
  }

  public start(
    options: RecordingOptions,
    getHudSummary: (timeSec: number) => string,
    callbacks: RecordingCallbacks = {}
  ): void {
    if (this.active) return;

    if (typeof MediaRecorder === 'undefined') {
      callbacks.onError?.('MediaRecorder is not supported in this browser.');
      return;
    }

    const srcCanvas = this.viewer.getCanvas();
    if (!srcCanvas || typeof srcCanvas.captureStream !== 'function') {
      callbacks.onError?.('Canvas video capture is not supported in this browser.');
      return;
    }

    const { mimeType, ext } = pickSupportedMimeType();
    this.chosenExt = ext;
    this.currentOptions = options;
    this.currentCallbacks = callbacks;
    this.chunks = [];

    // Save current playback state
    this.prevPlaying = this.viewer.isPlaying();
    this.prevSpeed = this.viewer.getSpeedMultiplier();

    // Seek to start time and configure playback speed
    this.viewer.setSimTimeSec(options.startSec);
    this.viewer.setSpeedMultiplier(options.speedMultiplier);

    let stream: MediaStream;

    if (options.includeHudStamp) {
      // Composite WebGL canvas + clean telemetry stamp onto a 2D canvas
      const comp = document.createElement('canvas');
      comp.width = srcCanvas.width;
      comp.height = srcCanvas.height;
      const ctx = comp.getContext('2d')!;
      this.compositeCanvas = comp;
      this.compositeCtx = ctx;
      stream = comp.captureStream(options.fps);
    } else {
      this.compositeCanvas = null;
      this.compositeCtx = null;
      stream = srcCanvas.captureStream(options.fps);
    }

    try {
      const recOpts: MediaRecorderOptions = {
        videoBitsPerSecond: 8_000_000,
      };
      if (mimeType) recOpts.mimeType = mimeType;
      this.recorder = new MediaRecorder(stream, recOpts);
    } catch (err) {
      callbacks.onError?.(`Unable to start recorder: ${String(err)}`);
      return;
    }

    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    this.recorder.onstop = () => {
      const blob = new Blob(this.chunks, { type: mimeType || 'video/webm' });
      const safePrefix = (options.filenamePrefix || 'flight_sim')
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '_');
      const filename = `${safePrefix}_${formatTag(options.startSec)}-${formatTag(options.endSec)}.${this.chosenExt}`;

      if (blob.size > 0) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        this.currentCallbacks?.onComplete?.(filename, blob.size);
      }

      this.cleanup();
    };

    this.active = true;
    this.recorder.start(250);
    this.viewer.setPlaying(true);

    const drawLoop = () => {
      if (!this.active) return;

      const t = this.viewer.getCurrentSimTimeSec();
      this.currentCallbacks?.onProgress?.(t, options.startSec, options.endSec);

      if (this.compositeCanvas && this.compositeCtx) {
        const w = srcCanvas.width;
        const h = srcCanvas.height;
        if (this.compositeCanvas.width !== w || this.compositeCanvas.height !== h) {
          this.compositeCanvas.width = w;
          this.compositeCanvas.height = h;
        }
        this.compositeCtx.drawImage(srcCanvas, 0, 0, w, h);

        // Draw crisp aviation telemetry bar at bottom-left of video
        const summary = getHudSummary(t);
        const padX = 16;
        const padY = 12;
        const fontSize = Math.max(13, Math.round(h * 0.017));
        this.compositeCtx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        const text = `T+ ${formatStamp(t)}   ${summary}`;
        const metrics = this.compositeCtx.measureText(text);
        const boxW = metrics.width + padX * 2;
        const boxH = fontSize + padY * 1.7;
        const x = 18;
        const y = h - boxH - 18;

        this.compositeCtx.fillStyle = 'rgba(10, 15, 28, 0.78)';
        this.compositeCtx.beginPath();
        this.compositeCtx.roundRect(x, y, boxW, boxH, 8);
        this.compositeCtx.fill();

        this.compositeCtx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        this.compositeCtx.lineWidth = 1.2;
        this.compositeCtx.stroke();

        this.compositeCtx.fillStyle = '#f1f5f9';
        this.compositeCtx.textBaseline = 'middle';
        this.compositeCtx.fillText(text, x + padX, y + boxH / 2 + 1);
      }

      if (t >= options.endSec - 0.05) {
        this.stop();
        return;
      }

      this.rafId = requestAnimationFrame(drawLoop);
    };

    this.rafId = requestAnimationFrame(drawLoop);
  }

  public stop(): void {
    if (!this.active) return;
    this.active = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.viewer.setPlaying(false);
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.stop();
    } else {
      this.cleanup();
    }
  }

  private cleanup(): void {
    this.active = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.viewer.setSpeedMultiplier(this.prevSpeed);
    this.viewer.setPlaying(this.prevPlaying);
    this.recorder = null;
    this.compositeCanvas = null;
    this.compositeCtx = null;
    this.currentOptions = null;
  }
}
