const MAX = 10 * 1024 * 1024;

/** Příloha z vybraného souboru: PDF beze změny, fotka se převede na PDF. Text = proč nejde použít. */
export async function readPdfFile(
  file: File,
): Promise<{ name: string; bytes: Uint8Array } | 'large' | 'badPdf'> {
  if (file.size > MAX) return 'large';
  if (!/^[^/\\\p{Cc}]+\.(pdf|jpe?g|png)$/iu.test(file.name) || file.name.length > 255)
    return 'badPdf';
  const photo = !/\.pdf$/i.test(file.name);
  const bytes = photo
    ? await (await import('./import/photo')).photoPdf(file)
    : new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MAX) return 'large';
  const decoder = new TextDecoder();
  if (
    !decoder.decode(bytes.subarray(0, 5)).startsWith('%PDF-') ||
    !decoder.decode(bytes.slice(-2048)).includes('%%EOF')
  )
    return 'badPdf';
  return { name: photo ? file.name.replace(/\.[^.]+$/, '.pdf') : file.name, bytes };
}
