/**
 * Rozpoznání rozvaděče z jednopólového schématu ve výkresu PDF (M7a).
 * Bez AI: vývody tvoří sloupce se shodným x (označení, jistič, kA, chránič; svisle kabel a popis),
 * příslušnost pod chránič se čte ze silné sběrnice pod jeho označením. Viz docs/plan/M7.md, sekce 2.
 */
import type { PdfPage, PdfText, Pt } from '../pdf/types';
import {
  type BreakerPoles,
  type ParsedCable,
  type ParsedEnclosure,
  parseBreaker,
  parseCable,
  parseEnclosureNotes,
  parseRcd,
} from './values';

export type RcdType = 'AC' | 'A' | 'F' | 'B';

export interface ImportedBreaker {
  curve: 'B' | 'C' | 'D';
  ratedA: number;
  poles: BreakerPoles;
  breakingKa?: number;
}

export interface ImportedOutput {
  /** Číslo vývodu z popisu („4 - …“); null, když ho výkres nemá. */
  number: string | null;
  designation: string;
  description: string | null;
  kind: 'circuit' | 'feeder' | 'reserve';
  breaker: ImportedBreaker | null;
  /** Označení chrániče nad vývodem, vestavěný chránič (RCBO), nebo null. */
  rcd: string | { integrated: true; residualMa: number; type: RcdType | null } | null;
  cable: ParsedCable | null;
  note?: string;
  /** Poloha označení ve výkresu (pt) – pro proklik z kontroly. */
  at: Pt;
}

export interface ImportedRcd {
  designation: string;
  ratedA: number;
  poles: number;
  residualMa: number;
  type: RcdType | null;
  outputs: string[];
  at: Pt;
}

export interface PanelImport {
  panel: {
    designation: string | null;
    fedFrom: { panel: string | null; output: string | null; cable: string | null } | null;
    network: 'TN-C-S' | 'TN-S' | 'TN-C' | 'TT' | 'IT' | null;
    enclosure: ParsedEnclosure & {
      mounting: 'flush' | 'surface' | null;
      reserveNotes: string[];
    };
    mainSwitch: { designation: string; poles: number; ratedA: number } | null;
    spd: { type: 'I' | 'II' | 'I+II' | 'III' } | null;
  };
  rcds: ImportedRcd[];
  outputs: ImportedOutput[];
}

const DEVICE_RE = /^FA[A-Z0-9]+$/;
const RCD_RE = /^(FI|QF)[A-Z0-9]*\d$/;
/** Tolerance shody x ve sloupci (pt). */
const COL_TOL = 1.5;
/** Svislé popisy a poznámky leží vlevo od sloupce, kabel těsně vlevo. */
const HEADER_LEFT = 18;
const CABLE_LEFT = 7;
const CABLE_RIGHT = 8;
/** Mezera mezi řadami přístrojů pod sebou (pt). */
const ROW_GAP = 150;

const isVertical = (t: PdfText) => Math.abs(t.angleDeg - 90) < 1;
const isHorizontal = (t: PdfText) => Math.abs(t.angleDeg) < 1;
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

function sentence(lines: string[]): string {
  const s = clean(lines.join(' ')).toLowerCase();
  return s ? s[0]!.toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? '' : '.') : s;
}

/** Texty pod označením ve stejném sloupci (do `depth` pt). */
function below(texts: PdfText[], at: Pt, depth: number): PdfText[] {
  return texts
    .filter(
      (t) =>
        isHorizontal(t) &&
        Math.abs(t.at.x - at.x) < COL_TOL &&
        t.at.y > at.y + 0.5 &&
        t.at.y <= at.y + depth,
    )
    .sort((a, b) => a.at.y - b.at.y);
}

/** Text vpravo na stejném řádku (např. „kA“ za „6“, „(A)“ za „30mA“). */
function rightOf(texts: PdfText[], t: PdfText, maxDx = 16): PdfText | undefined {
  return texts.find(
    (o) =>
      o !== t &&
      isHorizontal(o) &&
      Math.abs(o.at.y - t.at.y) < 0.6 &&
      o.at.x > t.at.x &&
      o.at.x - t.at.x <= maxDx,
  );
}

function rcdTypeNear(texts: PdfText[], t: PdfText): RcdType | null {
  const r = rightOf(texts, t);
  const m = r && /^\((AC|A|F|B)\)$/i.exec(r.str.trim());
  return m ? (m[1]!.toUpperCase() as RcdType) : null;
}

interface HLine {
  y: number;
  x1: number;
  x2: number;
}

/** Silné vodorovné úsečky (sběrnice) ve výkresu. */
function busbars(page: PdfPage, minWidth = 2): HLine[] {
  const out: HLine[] = [];
  for (const p of page.paths) {
    if (p.style.widthPt < minWidth || !p.style.stroke) continue;
    for (const s of p.segments) {
      if (s.kind !== 'line' || Math.abs(s.a.y - s.b.y) > 0.3) continue;
      const x1 = Math.min(s.a.x, s.b.x);
      const x2 = Math.max(s.a.x, s.b.x);
      if (x2 - x1 > 5) out.push({ y: s.a.y, x1, x2 });
    }
  }
  return out;
}

/** Řady přístrojů nad sebou: horní okraj pásu (y označení) a začátek další řady. */
function rowBand(rowsY: number[], y: number): { top: number; bottom: number } {
  const top = Math.max(...rowsY.filter((r) => r <= y + 0.5));
  const next = rowsY.filter((r) => r > y + ROW_GAP);
  return { top, bottom: next.length ? Math.min(...next) : Infinity };
}

function parseOutput(
  texts: PdfText[],
  d: PdfText,
  band: { top: number; bottom: number },
): ImportedOutput {
  const at = d.at;
  const col = below(texts, at, 16);
  let breaker: ImportedBreaker | null = null;
  let rcd: ImportedOutput['rcd'] = null;
  for (const t of col) {
    const b = parseBreaker(t.str);
    if (b && !breaker) {
      breaker = { ...b };
      continue;
    }
    const s = t.str.trim();
    if (/^\d+(?:[.,]\d+)?$/.test(s) && /^kA$/i.test(rightOf(texts, t, 8)?.str.trim() ?? '')) {
      if (breaker) breaker.breakingKa = Number(s.replace(',', '.'));
      continue;
    }
    const ma = /^(\d+)\s*mA$/i.exec(s);
    if (ma) rcd = { integrated: true, residualMa: Number(ma[1]), type: rcdTypeNear(texts, t) };
  }
  const left = texts.filter(
    (t) =>
      isVertical(t) &&
      t.at.y > band.top &&
      t.at.y < band.bottom &&
      t.at.x < at.x &&
      at.x - t.at.x <= HEADER_LEFT,
  );
  // kabel leží těsně u sloupce (u dvoumodulových přístrojů i kousek vpravo)
  const cableText = texts
    .filter(
      (t) =>
        isVertical(t) &&
        t.at.y > band.top &&
        t.at.y < band.bottom &&
        t.at.x - at.x <= CABLE_RIGHT &&
        at.x - t.at.x <= CABLE_LEFT &&
        parseCable(t.str),
    )
    .sort((a, b) => Math.abs(a.at.x - at.x) - Math.abs(b.at.x - at.x))[0];
  const cable = cableText ? parseCable(cableText.str) : null;
  const others = left.filter((t) => t !== cableText && !parseCable(t.str));
  // popis = největší písmo, poznámka = menší řádky
  const maxSize = Math.max(0, ...others.map((t) => t.sizePt));
  const header = others
    .filter((t) => Math.abs(t.sizePt - maxSize) < 0.2)
    .sort((a, b) => b.at.x - a.at.x)[0];
  const noteLines = others
    .filter((t) => t !== header && t.sizePt < maxSize - 0.2)
    .sort((a, b) => a.at.x - b.at.x)
    .map((t) => t.str);
  let number: string | null = null;
  let description: string | null = null;
  if (header) {
    const m = /^(\d+)\s*-\s*(.+)$/.exec(clean(header.str));
    number = m ? m[1]! : null;
    description = m ? clean(m[2]!) : clean(header.str);
  }
  // vývod do jiného rozvaděče: „(VÝVOD)“, „ROZVADĚČ …“ nebo písmenné označení (FARG, FAFVE)
  const kind: ImportedOutput['kind'] = /REZERVA/i.test(description ?? '')
    ? 'reserve'
    : /\(V[ÝY]VOD\)|^ROZVAD[ĚE][ČC]\b/i.test(description ?? '') || /^FA[A-Z]+$/.test(d.str.trim())
      ? 'feeder'
      : 'circuit';
  const out: ImportedOutput = {
    number,
    designation: d.str.trim(),
    description,
    kind,
    breaker,
    rcd,
    cable: kind === 'reserve' && !cable ? null : cable,
    at,
  };
  if (noteLines.length) out.note = sentence(noteLines);
  return out;
}

/** Rozpozná rozvaděč z obsahu stránky výkresu. */
export function parsePanelPage(page: PdfPage): PanelImport {
  const texts = page.texts.filter((t) => t.str.trim());
  const devices = texts
    .filter((t) => isHorizontal(t) && DEVICE_RE.test(t.str.trim()))
    // označení vývodu má pod sebou jistič (odliší ho od popisků ve schématu)
    .filter((t) => below(texts, t.at, 8).some((b) => parseBreaker(b.str)));
  // začátky řad: y označení, mezi řadami mezera > ROW_GAP
  const rowsY: number[] = [];
  for (const y of devices.map((t) => t.at.y).sort((a, b) => a - b))
    if (!rowsY.length || y - rowsY[rowsY.length - 1]! > ROW_GAP) rowsY.push(y);
  const outputs = devices
    .map((t) => parseOutput(texts, t, rowBand(rowsY, t.at.y)))
    .sort((a, b) => a.at.x - b.at.x);

  const bars = busbars(page);
  const rcds: ImportedRcd[] = [];
  for (const t of texts) {
    if (!isHorizontal(t) || !RCD_RE.test(t.str.trim())) continue;
    const col = below(texts, t.at, 12);
    const rating = col.map((c) => ({ c, r: parseRcd(c.str) })).find((x) => x.r);
    if (!rating) continue;
    const ma = col.find((c) => /^\d+\s*mA$/i.test(c.str.trim()));
    const type = rating.r!.type ?? (ma ? rcdTypeNear(texts, ma) : null);
    const lastY = Math.max(...col.map((c) => c.at.y));
    const bar = bars
      .filter(
        (b) =>
          b.y > lastY &&
          b.y < lastY + ROW_GAP / 2 &&
          b.x1 - COL_TOL <= t.at.x &&
          t.at.x <= b.x2 + COL_TOL,
      )
      .sort((a, b) => a.y - b.y)[0];
    // bez sběrnice: chránič v sérii s vývodem ve stejném sloupci pod ním
    const members = !bar
      ? outputs
          .filter(
            (o) => Math.abs(o.at.x - t.at.x) < COL_TOL && o.at.y > lastY && o.at.y < lastY + 60,
          )
          .slice(0, 1)
      : bar
        ? outputs.filter(
            (o) =>
              o.at.y > bar.y &&
              o.at.y < bar.y + ROW_GAP &&
              o.at.x >= bar.x1 - COL_TOL &&
              o.at.x <= bar.x2 + COL_TOL,
          )
        : [];
    for (const o of members) if (o.rcd === null) o.rcd = t.str.trim();
    rcds.push({
      designation: t.str.trim(),
      ratedA: rating.r!.ratedA,
      poles: rating.r!.poles,
      residualMa: rating.r!.residualMa,
      type,
      outputs: members.map((o) => o.number ?? o.designation),
      at: t.at,
    });
  }

  // hlavička rozvaděče
  const all = texts.map((t) => clean(t.str));
  const titleM = all.map((s) => /^ROZVAD[ĚE][ČC]\s*-\s*([A-Z0-9.]+)$/i.exec(s)).find(Boolean);
  const netM = all.map((s) => /\b(TN-C-S|TN-S|TN-C|TT|IT)\b/.exec(s)).find(Boolean);
  const qa = texts.find((t) => isHorizontal(t) && /^QA\d+$/.test(t.str.trim()));
  let mainSwitch: PanelImport['panel']['mainSwitch'] = null;
  if (qa) {
    const r = below(texts, qa.at, 12)
      .map((b) => /^(\d)\s*\/\s*(\d+)\s*A$/i.exec(b.str.trim()))
      .find(Boolean);
    if (r) mainSwitch = { designation: qa.str.trim(), poles: Number(r[1]), ratedA: Number(r[2]) };
  }
  const spdM = all
    .map((s) => /^(I\.?\s*\+\s*II|III|II|I)\.\s*STUPE[ŇN]$/i.exec(s.replace(/\s+/g, ' ')))
    .find(Boolean);
  const feedHeader = texts.find((t) => isVertical(t) && /p[řr][íi]vod\s+z\s+/i.test(t.str));
  let fedFrom: PanelImport['panel']['fedFrom'] = null;
  if (feedHeader) {
    const m = /p[řr][íi]vod\s+z\s+([A-Z0-9.]+)/i.exec(feedHeader.str)!;
    const cab = texts
      .filter(
        (t) =>
          isVertical(t) &&
          parseCable(t.str) &&
          t.at.x > feedHeader.at.x &&
          t.at.x - feedHeader.at.x <= 10,
      )
      .sort((a, b) => a.at.x - b.at.x)[0];
    fedFrom = { panel: m[1]!, output: null, cable: cab ? clean(cab.str) : null };
  }

  // poznámky ke skříni: velké písmo vlevo dole („Rozvodnice …“, „min. … TE“, „- Rozměry …“)
  // blok poznámek ke skříni: stejné x a písmo jako řádek „Rozvodnice … VÝROBCE TYP“
  const head = texts.find((t) => isHorizontal(t) && /^rozvodnice|^rozvad[ěe][čc] pro/i.test(t.str));
  const block = head
    ? texts.filter(
        (t) =>
          isHorizontal(t) &&
          Math.abs(t.at.x - head.at.x) < 2 &&
          Math.abs(t.sizePt - head.sizePt) < 0.2,
      )
    : texts.filter(isHorizontal);
  const noteLines = block
    .sort((a, b) => a.at.y - b.at.y)
    .map((t) => clean(t.str).replace(/^-\s*/, ''));
  const enclosureLines: string[] = [];
  let mounting: 'flush' | 'surface' | null = null;
  const reserveNotes: string[] = [];
  for (const l of noteLines) {
    if (/zapušt[ěe]n/i.test(l)) mounting ??= 'flush';
    if (/n[áa]st[ěe]nn|na om[íi]tku/i.test(l)) mounting ??= 'surface';
    if (/rezerva/i.test(l)) {
      // rozsah rezervy bývá velkým písmem ve výkresu skříně („min. 150 TE MOD“)
      const te = /\bTE\b/.test(l)
        ? null
        : texts
            .filter((t) => !block.includes(t) && /^min\.?\s*\d+\s*TE\b/i.test(clean(t.str)))
            .map((t) => /^min\.?\s*\d+\s*TE/i.exec(clean(t.str))![0])[0];
      reserveNotes.push(te ? `${l} ${te}` : l);
      continue;
    }
    const brand = /\b([A-Z]{3,})\s+([A-Z]{1,4}\d{2,4}[A-Z0-9]*)\s*$/.exec(l);
    if (brand && /rozvodnice|rozvad[ěe][čc]|sk[řr][íi][ňn]/i.test(l))
      enclosureLines.push(`${brand[1]} ${brand[2]}`);
    else if (/^min\.?\s*\d+.*TE|^rozm[ěe]ry|^kryt[íi]|^max\.?\s*proud/i.test(l))
      enclosureLines.push(l);
  }

  return {
    panel: {
      designation: titleM ? titleM[1]! : null,
      fedFrom,
      network: netM ? (netM[1] as PanelImport['panel']['network']) : null,
      enclosure: { ...parseEnclosureNotes(enclosureLines), mounting, reserveNotes },
      mainSwitch,
      spd: spdM
        ? {
            type: spdM[1]!.replace(/[.\s]/g, '').toUpperCase() as 'I' | 'II' | 'I+II' | 'III',
          }
        : null,
    },
    rcds,
    outputs,
  };
}

/**
 * Doplní, z kterého vývodu nadřazeného rozvaděče je rozvaděč napájen: výkres podružného
 * rozvaděče ho často neuvádí, v nadřazeném je vývod `FA<označení>` (např. RP/FARG → RG).
 */
export function resolveFeeds(imports: PanelImport[]): void {
  for (const imp of imports) {
    const f = imp.panel.fedFrom;
    const me = imp.panel.designation;
    if (!f?.panel || f.output || !me) continue;
    const parent = imports.find((p) => p.panel.designation === f.panel);
    const out = parent?.outputs.find((o) => o.designation === `FA${me}`);
    if (out) f.output = out.designation;
  }
}
