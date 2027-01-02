import QRCode from 'qrcode';

export type PrintFormat = 'poster' | 'cards';

// Embed the 300 dpi print artwork as a single JPEG image on an exact A4 PDF page.
export function a4Pdf(jpeg: Uint8Array, width: number, height: number) {
  const encode = (text: string) => new TextEncoder().encode(text);
  const chunks: BlobPart[] = [];
  const offsets = [0];
  let length = 0;
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? encode(part) : part;
    chunks.push(new Uint8Array(bytes));
    length += bytes.length;
  };
  const object = (id: number, body: string, binary?: Uint8Array) => {
    offsets[id] = length;
    push(id + ' 0 obj\n' + body);
    if (binary) {
      push('\nstream\n');
      push(binary);
      push('\nendstream');
    }
    push('\nendobj\n');
  };
  push('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(
    3,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.276 841.89] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>'
  );
  object(
    4,
    '<< /Type /XObject /Subtype /Image /Width ' +
      width +
      ' /Height ' +
      height +
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
      jpeg.length +
      ' >>',
    jpeg
  );
  const contents = encode('q\n595.276 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n');
  object(5, '<< /Length ' + contents.length + ' >>', contents);
  const xref = length;
  push('xref\n0 6\n0000000000 65535 f \n');
  for (let i = 1; i <= 5; i++) push(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  push('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(chunks, { type: 'application/pdf' });
}

export async function invitationPdf(
  name: string,
  date: string | null,
  link: string,
  format: PrintFormat
) {
  const matrix = QRCode.create(link, { errorCorrectionLevel: 'M' }).modules;
  const canvas = document.createElement('canvas');
  canvas.width = 2480;
  canvas.height = 3508;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Izrada pozivnice nije dostupna.');
  try {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const card = (x: number, y: number, w: number, h: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(w / 1000, h / 1414);
      ctx.fillStyle = '#fbf8ef';
      ctx.fillRect(0, 0, 1000, 1414);
      ctx.strokeStyle = '#b49a65';
      ctx.lineWidth = 2;
      ctx.strokeRect(25, 25, 950, 1364);
      ctx.lineWidth = 1;
      ctx.strokeRect(35, 35, 930, 1344);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const text = (value: string, yy: number, font: string, color = '#183d32') => {
        ctx.font = font;
        ctx.fillStyle = color;
        ctx.fillText(value, 500, yy, 850);
      };
      text('ReMoment', 110, '34px Georgia, serif', '#806331');
      text('✦', 187, '36px Georgia, serif', '#b49a65');
      text('PODIJELITE S NAMA', 255, '600 24px Arial, sans-serif', '#806331');
      // Keep long names and Croatian characters legible without cutting off words.
      let lines: string[] = [];
      let fontSize = 66;
      for (; fontSize >= 34; fontSize -= 4) {
        ctx.font = fontSize + 'px Georgia, serif';
        lines = [];
        let line = '';
        for (const word of name.split(/\s+/)) {
          const candidate = line ? line + ' ' + word : word;
          if (line && ctx.measureText(candidate).width > 820) {
            lines.push(line);
            line = word;
          } else line = candidate;
        }
        if (line) lines.push(line);
        if (lines.length <= 3 && lines.every((l) => ctx.measureText(l).width <= 820)) break;
      }
      if (lines.length > 3) lines = [name.slice(0, 65), name.slice(65, 130), name.slice(130)];
      const lineHeight = fontSize * 1.12;
      lines.forEach((line, i) =>
        text(line, 375 + (i - (lines.length - 1) / 2) * lineHeight, fontSize + 'px Georgia, serif')
      );
      if (date) {
        const label = date.slice(0, 10).split('-').reverse().join('.') + '.';
        text(label, 495, '28px Arial, sans-serif', '#806331');
      }
      // Draw a quiet zone and square modules, no logo or decoration over the code.
      const size = 480;
      const module = size / (matrix.size + 8);
      const left = (1000 - size) / 2;
      const top = 550;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(left, top, size, size);
      ctx.fillStyle = '#111111';
      for (let row = 0; row < matrix.size; row++)
        for (let col = 0; col < matrix.size; col++)
          if (matrix.get(row, col))
            ctx.fillRect(
              left + (col + 4) * module,
              top + (row + 4) * module,
              module + 0.15,
              module + 0.15
            );
      text('Skenirajte QR kod kamerom', 1110, '600 32px Arial, sans-serif');
      text('Dodajte fotografije i videozapise.', 1162, '28px Arial, sans-serif');
      text('Hvala što čuvate naše uspomene.', 1240, 'italic 28px Georgia, serif', '#806331');
      text('remoment · online uspomene', 1324, '21px Arial, sans-serif', '#806331');
      ctx.restore();
    };
    if (format === 'poster') {
      card(85, 106, 2310, 3296);
    } else {
      const w = 1120,
        h = 1590;
      for (let row = 0; row < 2; row++)
        for (let col = 0; col < 2; col++) card(100 + col * 1160, 144 + row * 1630, w, h);
    }
    const jpeg = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.98)
    );
    if (!jpeg) throw new Error('Pozivnica nije spremljena.');
    return a4Pdf(new Uint8Array(await jpeg.arrayBuffer()), canvas.width, canvas.height);
  } finally {
    canvas.width = canvas.height = 0;
  }
}
