import type { Id, PanelDevice, Project } from '@ed/core';
import type { CircuitRow } from './circuits';

/**
 * Jednopólové schéma rozvaděče (M5b R6) jako čistá geometrie: symboly, spoje, sběrnice a vývody
 * v abstraktních jednotkách. UI ho jen vykreslí (SVG); texty pro uživatele překládá UI podle `kind`.
 */

export type SldKind = 'supply' | 'meter' | 'mainSwitch' | 'spd' | 'rcd' | 'breaker' | 'rcbo';

export interface SldSymbol {
  kind: SldKind;
  /** Označení přístroje; u přívodu prázdné. */
  label: string;
  /** Parametry (`B16 · 1P`, `40 A · 30 mA · 4P`); u přívodu zdroj (`RH/FA30`), jinak prázdné. */
  text: string;
  x: number;
  y: number;
  panelDeviceId: Id | null;
}

export interface SldLine {
  points: { x: number; y: number }[];
}

export interface SldBusbar {
  x1: number;
  x2: number;
  y: number;
}

export interface SldOutput {
  circuit: string;
  panelDeviceId: Id;
  x: number;
  y: number;
  /** Fáze, kabel, místnosti – co je známé, v tomto pořadí. */
  lines: string[];
}

export interface SingleLineDiagram {
  width: number;
  height: number;
  symbols: SldSymbol[];
  lines: SldLine[];
  busbars: SldBusbar[];
  outputs: SldOutput[];
}

/** Rozměry schématu: šířka sloupce a výška úrovně. */
export const SLD = { col: 90, level: 70, margin: 50 } as const;

const cmp = (a: PanelDevice, b: PanelDevice) =>
  a.label.localeCompare(b.label, 'cs', { numeric: true }) || (a.id < b.id ? -1 : 1);

function params(pd: PanelDevice): string {
  const parts: string[] = [];
  if (pd.kind === 'breaker' || pd.kind === 'rcbo') {
    const r = `${pd.characteristic ?? ''}${pd.ratedCurrentA ?? ''}`;
    if (r) parts.push(r);
  } else if (pd.ratedCurrentA !== null) parts.push(`${pd.ratedCurrentA} A`);
  if (pd.residualMa !== null) parts.push(`${pd.residualMa} mA`);
  if (pd.poles !== null) parts.push(`${pd.poles}P`);
  return parts.join(' · ');
}

export function singleLineDiagram(
  p: Project,
  panelId: Id,
  rows: readonly CircuitRow[],
): SingleLineDiagram {
  const panel = p.panels[panelId];
  const all = Object.values(p.panelDevices)
    .filter((d) => d.panelId === panelId)
    .sort(cmp);
  const of = (...kinds: PanelDevice['kind'][]) => all.filter((d) => kinds.includes(d.kind));
  const { col, level, margin } = SLD;
  const symbols: SldSymbol[] = [];
  const lines: SldLine[] = [];
  const busbars: SldBusbar[] = [];
  const outputs: SldOutput[] = [];
  const sym = (pd: PanelDevice | null, kind: SldKind, x: number, y: number, text?: string) =>
    symbols.push({
      kind,
      label: pd?.label ?? '',
      text: text ?? (pd ? params(pd) : ''),
      x,
      y,
      panelDeviceId: pd?.id ?? null,
    });
  const wire = (x1: number, y1: number, x2: number, y2: number) =>
    lines.push({
      points: [
        { x: x1, y: y1 },
        { x: x2, y: y2 },
      ],
    });

  // sloupce větví hlavní sběrnice
  type Branch =
    | { kind: 'spd'; pd: PanelDevice; cols: number }
    | { kind: 'rcd'; pd: PanelDevice; breakers: PanelDevice[]; cols: number }
    | { kind: 'single'; pd: PanelDevice; cols: number };
  const outgoing = of('breaker', 'rcbo');
  const branches: Branch[] = [
    ...of('spd').map((pd): Branch => ({ kind: 'spd', pd, cols: 1 })),
    ...of('rcd').map((pd): Branch => {
      const breakers = outgoing.filter((b) => b.rcdId === pd.id && b.kind === 'breaker');
      return { kind: 'rcd', pd, breakers, cols: Math.max(1, breakers.length) };
    }),
    ...outgoing
      .filter((b) => b.kind === 'rcbo' || !b.rcdId || !p.panelDevices[b.rcdId])
      .map((pd): Branch => ({ kind: 'single', pd, cols: 1 })),
  ];
  const totalCols = Math.max(
    1,
    branches.reduce((s, b) => s + b.cols, 0),
  );
  const width = margin * 2 + totalCols * col;

  // vstupní řetěz: přívod → elektroměr → hlavní vypínač, nad levým okrajem sběrnice
  const x0 = margin + col / 2;
  const feed = panel?.feedDeviceId ? p.panelDevices[panel.feedDeviceId] : undefined;
  const feedText = feed ? `${p.panels[feed.panelId]?.label ?? '?'}/${feed.label}` : '';
  let y = margin;
  sym(null, 'supply', x0, y, feedText);
  for (const pd of [...of('meter'), ...of('mainSwitch')]) {
    wire(x0, y, x0, y + level);
    y += level;
    sym(pd, pd.kind as SldKind, x0, y);
  }
  const busY = y + level;
  wire(x0, y, x0, busY);
  busbars.push({ x1: x0, x2: Math.max(x0, margin + (totalCols - 0.5) * col), y: busY });

  const branchY = busY + level;
  const subY = branchY + level;
  const leafY = subY + level;
  const outY = leafY + level;
  const output = (pd: PanelDevice, x: number) => {
    for (const r of rows.filter((r) => r.panelDeviceId === pd.id)) {
      wire(x, leafY, x, outY);
      outputs.push({
        circuit: r.circuit,
        panelDeviceId: pd.id,
        x,
        y: outY,
        lines: [r.phase ?? '', r.cableTypes.join(', '), r.rooms.join(', ')].filter(Boolean),
      });
    }
  };

  let c = 0;
  for (const b of branches) {
    const left = margin + c * col + col / 2;
    const center = left + ((b.cols - 1) * col) / 2;
    if (b.kind === 'spd') {
      wire(center, busY, center, branchY);
      sym(b.pd, 'spd', center, branchY);
    } else if (b.kind === 'single') {
      wire(center, busY, center, leafY);
      sym(b.pd, b.pd.kind === 'rcbo' ? 'rcbo' : 'breaker', center, leafY);
      output(b.pd, center);
    } else {
      wire(center, busY, center, branchY);
      sym(b.pd, 'rcd', center, branchY);
      wire(center, branchY, center, subY);
      if (b.breakers.length) {
        busbars.push({ x1: left, x2: left + (b.breakers.length - 1) * col, y: subY });
        b.breakers.forEach((br, i) => {
          const x = left + i * col;
          wire(x, subY, x, leafY);
          sym(br, 'breaker', x, leafY);
          output(br, x);
        });
      }
    }
    c += b.cols;
  }

  return { width, height: outY + level * 2 + margin, symbols, lines, busbars, outputs };
}
