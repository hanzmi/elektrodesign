/** Stáhne bajty jako soubor (uložení projektu bez serveru). */
export function downloadBytes(bytes: Uint8Array, fileName: string, mime = 'application/zip'): void {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Název souboru z názvu projektu: bez diakritiky a nepovolených znaků. */
export function projectFileName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${base || 'projekt'}.edc`;
}

/** MIME typ sešitu XLSX. */
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
