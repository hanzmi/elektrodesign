export async function photoPdf(file: File) {
  const { jpegToPdf } = await import('@ed/io/vector');
  return jpegToPdf(await photoJpeg(file));
}
export async function photoJpeg(file: File, maxSide = 3200, quality = 0.95) {
  const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (!(
    (header[0] === 255 && header[1] === 216 && header[2] === 255) ||
    (header[0] === 137 && header[1] === 80 && header[2] === 78 && header[3] === 71)
  ))
    throw Error('JPG/PNG');
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  const jpg = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('JPEG'))), 'image/jpeg', quality),
  );
  return new Uint8Array(await jpg.arrayBuffer());
}
