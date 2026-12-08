import { useEffect, useState } from 'react';
import type { RenderedPage } from './pdf';

/**
 * Lehký vstup k PDF: pdf.js (~1 MB) se načte až při první potřebě, ne se startem aplikace.
 * Modul ./pdf nastaví worker pdf.js, proto se načítá před @ed/import.
 */
export async function loadPdfTools() {
  const pdf = await import('./pdf');
  const importer = await import('@ed/import');
  return { ...pdf, ...importer };
}

/** Vykreslená stránka PDF pro podklad (null, dokud se nevykreslí nebo když bajty chybí). */
export function usePdfPage(bytes: Uint8Array | undefined, pageNumber: number, enabled = true) {
  const [page, setPage] = useState<RenderedPage | null>(null);
  useEffect(() => {
    setPage(null);
    if (!bytes || !enabled) return;
    let alive = true;
    loadPdfTools()
      .then((m) => m.renderPdfPage(bytes, pageNumber))
      .then((p) => alive && setPage(p))
      .catch(() => alive && setPage(null));
    return () => {
      alive = false;
    };
  }, [bytes, pageNumber, enabled]);
  return page;
}

export const isPdf = (bytes: Uint8Array | undefined) =>
  !!bytes && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
