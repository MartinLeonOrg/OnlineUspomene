export async function collage(shots: Blob[], caption: string, date: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 2250;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error();
  ctx.fillStyle = '#fffcf4';
  ctx.fillRect(0, 0, 1080, 2250);
  for (const [i, shot] of shots.entries()) {
    const img = await createImageBitmap(shot);
    const scale = Math.max(984 / img.width, 640 / img.height);
    const w = 984 / scale,
      h = 640 / scale;
    ctx.drawImage(img, (img.width - w) / 2, (img.height - h) / 2, w, h, 48, 48 + i * 666, 984, 640);
    img.close();
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#28483c';
  ctx.font = 'italic 68px Georgia, serif';
  ctx.fillText(caption, 540, 2120, 980);
  ctx.font = '32px sans-serif';
  ctx.fillText(date || 'ReMoment', 540, 2190, 980);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error())), 'image/jpeg', 0.96)
  );
}
