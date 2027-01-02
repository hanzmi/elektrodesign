import { strToU8, zipSync } from 'fflate';
import type { Project } from '@ed/core';

/** Kopie projektu pro předání bez názvů a textů, které napsal uživatel. ID a rozměry zůstanou. */
export function anonymousProject(
  p: Project,
  label: (kind: 'house' | 'room' | 'passage' | 'stair' | 'roof' | 'equipment') => string,
): Project {
  const map = <T extends object>(
    rows: Record<string, T>,
    change: (row: T, n: number) => T,
  ): Record<string, T> =>
    Object.fromEntries(Object.entries(rows).map(([id, x], i) => [id, change(x, i + 1)]));
  return {
    ...p,
    name: label('house'),
    rooms: map(p.rooms, (r, n) => ({ ...r, name: label('room'), number: String(n) })),
    passages: map(p.passages, (r, n) => ({ ...r, name: `${label('passage')} ${n}` })),
    equipment: map(p.equipment, (r) => ({ ...r, name: label('equipment') })),
    ...(p.stairs && {
      stairs: p.stairs.map((x, i) => ({ ...x, name: `${label('stair')} ${i + 1}` })),
    }),
    ...(p.roofs && { roofs: p.roofs.map((x, i) => ({ ...x, name: `${label('roof')} ${i + 1}` })) }),
    ...(p.visual?.views && {
      visual: {
        ...p.visual,
        views: p.visual.views.map((v, i) => ({ ...v, name: `Kamera ${i + 1}` })),
      },
    }),
  };
}

/** Bloky JPEG s údaji o snímku (EXIF s polohou, XMP, komentář); obraz se nemění. */
export function stripJpeg(bytes: Uint8Array): Uint8Array {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const keep: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1]!;
    if (marker === 0xda) break;
    const end = i + 2 + bytes[i + 2]! * 256 + bytes[i + 3]!;
    // APP0 (JFIF), APP2 (profil barev) a APP14 (Adobe) jsou potřeba ke správným barvám
    const drop =
      marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xe2 && marker !== 0xee);
    if (!drop) keep.push(bytes.subarray(i, end));
    i = end;
  }
  keep.push(bytes.subarray(i));
  const out = new Uint8Array(keep.reduce((s, x) => s + x.length, 0));
  let at = 0;
  for (const x of keep) {
    out.set(x, at);
    at += x.length;
  }
  return out;
}

/** Balíček bez absolutních cest a bez spustitelných souborů. Stejný vstup dá stejné bajty. */
export function packFiles(files: Readonly<Record<string, Uint8Array | string>>): Uint8Array {
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, v]) => [name, typeof v === 'string' ? strToU8(v) : v]),
    ),
    // GLB je už jen z čísel a obrázků, rychlejší stupeň stačí
    { level: 4, mtime: new Date('2000-01-01T00:00:00') },
  );
}
