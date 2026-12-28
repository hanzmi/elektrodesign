import {
  CENTRAL_MIDDLE_NAMES,
  SCENE_DPT,
  FUNCTION_ROLE,
  GA_AREAS,
  GA_ROLES,
  type ControlFunction,
  type GaRole,
  type GroupAddress,
  type KnxScheme,
  type Project,
  gaAreaOf,
  gaRoleOf,
} from '@ed/core';
import type { CatalogItem } from '@ed/catalog';
import { keyNames } from './connection-commands';
import { knxIndex } from './knx-elements';
import { knxSchemeOf } from './knx-plan';
import { parseGroupAddress } from './wiring-commands';

/**
 * Export skupinových adres pro ETS (US-09): CSV se třemi úrovněmi jako export ETS
 * („Group name“, „Address“ …) a XML ve formátu ETS GA export. Hlavní a střední skupiny se
 * pojmenují podle struktury adres projektu, datový typ má každá adresa.
 */

/** Datový typ, který roli odpovídá podle schématu projektu. */
export const roleDpt = (scheme: KnxScheme, role: GaRole | 'scene'): string =>
  role === 'scene' ? SCENE_DPT : scheme.roles[role].dpt;

/** Datový typ povelu funkce ve výchozí roli. */
export const functionDpt = (p: Pick<Project, 'knxScheme'>, f: ControlFunction): string =>
  roleDpt(knxSchemeOf(p), FUNCTION_ROLE[f]);

/**
 * Datový typ adresy „1.001“: uložený, jinak podle role (ručně zadané adresy a adresy
 * z dřívějších verzí). Null = uživatel nebo import ho uvedl jako neznámý.
 */
export const gaDpt = (
  p: Pick<Project, 'knxScheme'>,
  g: Pick<GroupAddress, 'dpt' | 'role' | 'function'>,
): string | null => (g.dpt !== undefined ? g.dpt : roleDpt(knxSchemeOf(p), gaRoleOf(g)));

/** „1.001“ → „DPST-1-1“ (zápis ETS). */
export function etsDpt(dpt: string): string {
  const [main, sub] = dpt.split('.');
  return `DPST-${Number(main)}-${Number(sub)}`;
}

const FUNCTION_CS: Record<ControlFunction, string> = {
  switch: 'Spínání',
  dim: 'Stmívání',
  blind: 'Žaluzie',
  scene: 'Scény',
};

const FUNCTION_BY_GROUP: Record<number, ControlFunction> = {
  1: 'switch',
  2: 'dim',
  3: 'blind',
  4: 'scene',
};

const q = (s: string) => `"${s.replaceAll('"', '""')}"`;
const oneLine = (s: string) => s.replace(/\s*[\r\n]+\s*/g, ' ');

export interface GroupAddressExportOptions {
  /** Název funkce pro hlavní/střední skupinu (UI předá text z i18n). */
  functionName?: (f: ControlFunction) => string;
  /** Katalog: přiřadí stisky k adresám vícekanálových pásků; bez něj jen podle shodného cíle. */
  itemOf?: (code: string) => CatalogItem | null;
  /** Poznámka u adres, které je třeba ověřit podle přístroje. */
  verifyText?: string;
}

interface EtsRow {
  name: string;
  address: [number, number, number];
  dpt: string | null;
  description: string;
}
interface EtsGroup {
  main: number;
  name: string;
  middles: { middle: number; name: string; rows: EtsRow[] }[];
}

/** Adresy projektu seřazené do hlavních a středních skupin. */
function etsGroups(p: Project, opts: GroupAddressExportOptions): EtsGroup[] {
  const fnName = opts.functionName ?? ((f: ControlFunction) => FUNCTION_CS[f]);
  const scheme = knxSchemeOf(p);
  const floorName = (i: number) => {
    const id = p.floorOrder[i];
    return (id && p.floors[id]?.name) || String(i);
  };
  const functionGroup = (n: number) => {
    const f = FUNCTION_BY_GROUP[n];
    return f ? fnName(f) : String(n);
  };
  const roles = p.groupAddressScheme === 'roles';
  const areaAt = (main: number) => GA_AREAS.find((a) => scheme.areas[a].main === main);
  const mainName = (main: number) => {
    if (!roles)
      return p.groupAddressScheme === 'floorFunction' ? floorName(main) : functionGroup(main);
    const area = areaAt(main);
    if (area) return scheme.areas[area].name;
    return main === scheme.central.main ? scheme.central.name : String(main);
  };
  const middleName = (main: number, middle: number) => {
    if (!roles)
      return p.groupAddressScheme === 'floorFunction' ? functionGroup(middle) : floorName(middle);
    if (main === scheme.central.main) return CENTRAL_MIDDLE_NAMES[middle] ?? String(middle);
    const role = GA_ROLES.find(
      (r) => gaAreaOf(r) === areaAt(main) && scheme.roles[r].middle === middle,
    );
    return role ? scheme.roles[role].name : String(middle);
  };

  const index = knxIndex(p, opts.itemOf ?? (() => null));
  const presses = new Map<string, string[]>();
  for (const l of Object.values(p.controlLinks)) {
    const b = l.binding;
    if (!b) continue;
    const g = index.addressFor(l);
    if (!g) continue;
    const d = p.devices[l.controllerId]!;
    const label = d.label.trim() || d.catalogCode + ' ' + d.id.slice(-8);
    const text = [
      label,
      'klávesa ' + b.key,
      b.long ? 'dlouhý stisk' : 'krátký stisk',
      keyNames[b.action] + (b.scene ? ' ' + b.scene : ''),
    ].join(' · ');
    presses.set(g.id, [...(presses.get(g.id) ?? []), text]);
  }
  const rows = Object.values(p.groupAddresses)
    .flatMap((g): EtsRow[] => {
      const address = parseGroupAddress(g.address);
      if (!address) return [];
      const description = [
        ...(g.verify ? [opts.verifyText ?? 'ověřit podle přístroje'] : []),
        ...(presses.get(g.id) ?? []),
      ].join(' | ');
      return [
        { name: oneLine(g.name), address, dpt: gaDpt(p, g), description: oneLine(description) },
      ];
    })
    .sort(({ address: a }, { address: b }) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const out: EtsGroup[] = [];
  for (const row of rows) {
    const [main, middle] = row.address;
    let group = out.at(-1);
    if (group?.main !== main) out.push((group = { main, name: mainName(main), middles: [] }));
    let sub = group.middles.at(-1);
    if (sub?.middle !== middle)
      group.middles.push((sub = { middle, name: middleName(main, middle), rows: [] }));
    sub.rows.push(row);
  }
  return out;
}

export function groupAddressCsv(p: Project, opts: GroupAddressExportOptions = {}): string {
  const rows = [
    ['Group name', 'Address', 'Central', 'Unfiltered', 'Description', 'DatapointType', 'Security'],
  ];
  for (const g of etsGroups(p, opts)) {
    rows.push([g.name, `${g.main}/-/-`, '', '', '', '', 'Auto']);
    for (const m of g.middles) {
      rows.push([m.name, `${g.main}/${m.middle}/-`, '', '', '', '', 'Auto']);
      for (const r of m.rows)
        rows.push([
          r.name,
          r.address.join('/'),
          '',
          '',
          r.description,
          r.dpt ? etsDpt(r.dpt) : '',
          'Auto',
        ]);
    }
  }
  return '\uFEFF' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}

/** Hodnota atributu XML; znaky, které XML 1.0 nedovoluje, se vynechají. */
const attr = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\t', '&#9;');

/** XML „ETS GA export“ (Skupinové adresy → Importovat v ETS). Rozsahy jsou 16bitové adresy. */
export function groupAddressXml(p: Project, opts: GroupAddressExportOptions = {}): string {
  const lines = [
    '<?xml version="1.0" encoding="utf-8" standalone="yes"?>',
    '<GroupAddress-Export xmlns="http://knx.org/xml/ga-export/01">',
  ];
  // adresa 0/0/0 neexistuje, první rozsah začíná jedničkou
  const range = (name: string, start: number, size: number) =>
    `<GroupRange Name="${attr(name)}" RangeStart="${Math.max(1, start)}" RangeEnd="${start + size - 1}">`;
  for (const g of etsGroups(p, opts)) {
    lines.push('  ' + range(g.name, g.main * 2048, 2048));
    for (const m of g.middles) {
      lines.push('    ' + range(m.name, g.main * 2048 + m.middle * 256, 256));
      for (const r of m.rows)
        lines.push(
          `      <GroupAddress Name="${attr(r.name)}" Address="${r.address.join('/')}"` +
            (r.description ? ` Description="${attr(r.description)}"` : '') +
            (r.dpt ? ` DPTs="${etsDpt(r.dpt)}"` : '') +
            ' />',
        );
      lines.push('    </GroupRange>');
    }
    lines.push('  </GroupRange>');
  }
  lines.push('</GroupAddress-Export>');
  return lines.join('\r\n') + '\r\n';
}
