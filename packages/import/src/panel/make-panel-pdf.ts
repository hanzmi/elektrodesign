import { makePdf } from '../pdf/make-pdf';

/**
 * Syntetický výkres rozvaděče RX (žádná soukromá data) pro testy importu rozvaděče z PDF:
 * přívod, QA1, SPD, chránič FI01 se sběrnicí nad FA2–FA3, vývody FARX a FA1, RCBO FA4,
 * poznámky ke skříni. Helvetica/WinAnsi neumí Č, Ě, Ř…: ty se zapíší bez háčku.
 */
const H = 800;

/** Text do řetězce PDF: znaky WinAnsi jako osmičkové kódy, ostatní bez diakritiky. */
function pdfStr(s: string): string {
  const latin1 = new Set('ÁÉÍÓÚÝáéíóúýŠšŽž');
  const cp1252: Record<string, number> = { Š: 0x8a, š: 0x9a, Ž: 0x8e, ž: 0x9e };
  let out = '';
  for (const ch of s) {
    if (ch === '(' || ch === ')' || ch === '\\') out += `\\${ch}`;
    else if (ch.charCodeAt(0) < 128) out += ch;
    else if (latin1.has(ch)) {
      const code = cp1252[ch] ?? ch.charCodeAt(0);
      out += `\\${code.toString(8).padStart(3, '0')}`;
    } else out += ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
  }
  return out;
}

/** Vodorovný text v souřadnicích listu (y dolů). */
const h = (s: string, x: number, y: number, size = 3.3) =>
  `BT /F1 ${size} Tf 1 0 0 1 ${x} ${H - y} Tm (${pdfStr(s)}) Tj ET`;
/** Svislý text zdola nahoru. */
const v = (s: string, x: number, y: number, size = 7.2) =>
  `BT /F1 ${size} Tf 0 1 -1 0 ${x} ${H - y} Tm (${pdfStr(s)}) Tj ET`;

export function makePanelPdf(): Uint8Array {
  const outputs: [string, number, string, string, string | null][] = [
    ['FARX', 200, 'B20A/3', 'ROZVADĚČ X', 'CYKY-J 5x6'],
    ['FA1', 240, 'B16A/3', '1 - WALL BOX (VÝVOD)', 'CYKY-J 5x4'],
    ['FA2', 380, 'B16A/1', '2 - ZÁSUVKY', 'CYKY-J 3x2,5'],
    ['FA3', 420, 'B16A/1', '3 - REZERVA', null],
  ];
  const content = [
    h('ROZVADĚČ - RX', 120, 54, 10.8),
    h('3+N+PE~50Hz, 230/400V, TN-S, Ik<6kA', 130, 67, 5.4),
    h('QA1', 100, 180),
    h('3/40A', 100, 189),
    h('II. STUPEŇ', 150, 195, 3.6),
    h('FI01', 360, 110),
    h('40/4/0,03', 360, 115),
    h('30mA', 360, 120),
    h('(A)', 371, 120),
    ...outputs.flatMap(([d, x, b, desc, cab]) => [
      h(d, x, 200),
      h(b, x, 205),
      h('6', x, 210),
      h('kA', x + 4.5, 210),
      v(desc, x - 15, 484),
      ...(cab ? [v(cab, x - 5, 406, 8.2)] : []),
    ]),
    h('FA4', 460, 200),
    h('B10/1+N', 460, 205),
    h('30mA', 460, 210),
    h('(A)', 471, 210),
    v('4 - OSVĚTLENÍ', 445, 484),
    v('CYKY-J 3x1,5', 466, 406, 8.2),
    h('Rozvodnice pro zapuštěnou montáž HAGER VU24NE', 37, 593, 10.8),
    h('min. 24 TE MOD', 37, 606, 10.8),
    h('- Krytí IP30/20B', 37, 620, 10.8),
    // sběrnice chrániče FI01 nad FA2–FA3
    `2.83 w 0 0 0 RG 355 ${H - 146} m 430 ${H - 146} l S`,
  ].join('\n');
  return makePdf({ widthPt: 1000, heightPt: H, content });
}
