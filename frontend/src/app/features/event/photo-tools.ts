export const styles = [
  { name: 'Prirodno', filter: 'none' },
  { name: 'Toplo', filter: 'sepia(28%)' },
  { name: 'Živo', filter: 'saturate(140%)' },
  { name: 'Crno-bijelo', filter: 'grayscale(100%)' },
];
export const ratios = [
  { label: 'Izvorni', ratio: 0 },
  { label: '1:1', ratio: 1 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '16:9', ratio: 16 / 9 },
];

export function orientedRatio(source: number, ratio: number) {
  return ratio ? (source < 1 ? 1 / ratio : ratio) : source;
}

// Process narrow strips on browsers without CanvasRenderingContext2D.filter.
function tint(ctx: CanvasRenderingContext2D, style: number, light: number) {
  const { width, height } = ctx.canvas;
  for (let y = 0; y < height; y += 96) {
    const strip = ctx.getImageData(0, y, width, Math.min(96, height - y));
    const p = strip.data;
    for (let i = 0; i < p.length; i += 4) {
      const r = p[i],
        g = p[i + 1],
        b = p[i + 2];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (style === 1) {
        p[i] = (0.72 * r + 0.28 * (0.393 * r + 0.769 * g + 0.189 * b)) * light;
        p[i + 1] = (0.72 * g + 0.28 * (0.349 * r + 0.686 * g + 0.168 * b)) * light;
        p[i + 2] = (0.72 * b + 0.28 * (0.272 * r + 0.534 * g + 0.131 * b)) * light;
      } else {
        const s = style === 3 ? 0 : style === 2 ? 1.4 : 1;
        p[i] = (l + (r - l) * s) * light;
        p[i + 1] = (l + (g - l) * s) * light;
        p[i + 2] = (l + (b - l) * s) * light;
      }
    }
    ctx.putImageData(strip, 0, y);
  }
}

export async function renderPhoto(
  video: HTMLVideoElement,
  still: Blob | null,
  ratio: number,
  style: number,
  brightness: number,
  mirror: boolean,
  zoom: number
) {
  const bitmap =
    still && typeof createImageBitmap === 'function'
      ? await createImageBitmap(still).catch(() => null)
      : null;
  const w = bitmap?.width || video.videoWidth,
    h = bitmap?.height || video.videoHeight;
  const target = orientedRatio(w / h, ratio);
  const width = Math.round(Math.min(w, h * target) / zoom),
    height = Math.round(Math.min(h, w / target) / zoom);
  const canvas = document.createElement('canvas');
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx || !width || !height) throw new Error('Kamera nije spremna.');
    if (mirror) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(
      bitmap || video,
      (w - width) / 2,
      (h - height) / 2,
      width,
      height,
      0,
      0,
      width,
      height
    );
    if (style || brightness !== 100) tint(ctx, style, brightness / 100);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.98));
  } finally {
    bitmap?.close();
    canvas.width = canvas.height = 0;
  }
}
