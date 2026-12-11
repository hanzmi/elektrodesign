/**
 * Parsery hodnot z textové vrstvy výkresu rozvaděče (jistič, chránič, kabel, poznámky ke skříni).
 * Čistě textové, bez znalosti polohy; zápisy podle reálných výkresů (docs/FINDINGS.md).
 */

export type BreakerPoles = '1' | '1+N' | '2' | '3' | '3+N' | '4';

export interface ParsedBreaker {
  curve: 'B' | 'C' | 'D';
  ratedA: number;
  poles: BreakerPoles;
}

export interface ParsedRcd {
  ratedA: number;
  poles: number;
  residualMa: number;
  type: 'AC' | 'A' | 'F' | 'B' | null;
}

export interface ParsedCable {
  type: string;
  cores: number;
  crossSectionMm2: number;
}

export interface ParsedEnclosure {
  manufacturer: string | null;
  type: string | null;
  modulesMin: number | null;
  modulesExtra: number | null;
  dimensionsMm: [number, number, number] | null;
  ip: string | null;
  maxCurrentA: number | null;
}

const num = (s: string) => Number(s.replace(',', '.'));

/** `B16A/3`, `B16/1+N`, `C20A/3` → charakteristika, proud, póly. */
export function parseBreaker(text: string): ParsedBreaker | null {
  const m = /^([BCD])\s*(\d+(?:[.,]\d+)?)\s*A?\s*\/\s*(1\+N|3\+N|[1-4])$/i.exec(text.trim());
  if (!m) return null;
  return {
    curve: m[1]!.toUpperCase() as ParsedBreaker['curve'],
    ratedA: num(m[2]!),
    poles: m[3]!.toUpperCase() as BreakerPoles,
  };
}

/** `40/4/0,03`, `25/4/0,03 (B)` → jmenovitý proud, póly, reziduální proud v mA, typ. */
export function parseRcd(text: string): ParsedRcd | null {
  const m = /^(\d+)\s*\/\s*([24])\s*\/\s*(\d+(?:[.,]\d+)?)\s*A?\s*(?:\((AC|A|F|B)\))?$/i.exec(
    text.trim(),
  );
  if (!m) return null;
  return {
    ratedA: Number(m[1]),
    poles: Number(m[2]),
    residualMa: Math.round(num(m[3]!) * 1000),
    type: (m[4]?.toUpperCase() as ParsedRcd['type']) ?? null,
  };
}

/** `CYKY-J 5x4`, `CYKY-J 3x2,5`, `CYKY-J 5×6` → typ, žíly, průřez. */
export function parseCable(text: string): ParsedCable | null {
  const m = /^([A-Z][A-Z0-9-]*)\s+(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)$/i.exec(text.trim());
  if (!m) return null;
  return { type: m[1]!.toUpperCase(), cores: Number(m[2]), crossSectionMm2: num(m[3]!) };
}

/** Poznámky u skříně (`HAGER VU48NE`, `min. 48 + 8 TE`, `Rozměry …`, `Krytí …`, `Max. proud …`). */
export function parseEnclosureNotes(lines: string[]): ParsedEnclosure {
  const out: ParsedEnclosure = {
    manufacturer: null,
    type: null,
    modulesMin: null,
    modulesExtra: null,
    dimensionsMm: null,
    ip: null,
    maxCurrentA: null,
  };
  for (const raw of lines) {
    const l = raw.trim();
    let m: RegExpExecArray | null;
    if ((m = /min\.?\s*(\d+)\s*(?:\+\s*(\d+))?\s*TE/i.exec(l))) {
      out.modulesMin = Number(m[1]);
      out.modulesExtra = m[2] ? Number(m[2]) : null;
    } else if ((m = /rozm[eě]ry\s*(\d+)\s*[x×]\s*(\d+)\s*[x×]\s*(\d+)/i.exec(l))) {
      out.dimensionsMm = [Number(m[1]), Number(m[2]), Number(m[3])];
    } else if ((m = /\b(IP\s?\d{2}(?:\/\d{2}[A-D]?)?)/i.exec(l))) {
      out.ip = m[1]!.replace(/\s/g, '').toUpperCase();
    } else if ((m = /max\.?\s*proud\D*(\d+(?:[.,]\d+)?)\s*A/i.exec(l))) {
      out.maxCurrentA = num(m[1]!);
    } else if ((m = /^([A-ZÁ-Ž][A-Za-zÁ-ž]+)\s+([A-Z]{1,4}\d{2,4}[A-Z0-9]*)$/.exec(l))) {
      out.manufacturer = m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase();
      out.type = m[2]!;
    }
  }
  return out;
}
