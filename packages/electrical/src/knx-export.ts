import type { ControlFunction, GroupAddress, Project } from '@ed/core';
import { keyNames } from './connection-commands';
import { groupAddressOf, parseGroupAddress } from './wiring-commands';

/**
 * Export skupinových adres pro ETS (US-09): CSV se třemi úrovněmi jako export ETS
 * („Group name“, „Address“ …); hlavní a střední skupiny mají vlastní řádky s pomlčkou.
 * Datový typ podle funkce: spínání 1.001, stmívání 3.007, žaluzie 1.008, scéna 17.001.
 */

/** Datový typ ETS podle funkce (export i kontrola importu). */
export const KNX_DPT: Record<ControlFunction, string> = {
  switch: 'DPST-1-1',
  dim: 'DPST-3-7',
  blind: 'DPST-1-8',
  scene: 'DPST-17-1',
};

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

export interface GroupAddressCsvOptions {
  /** Název funkce pro hlavní/střední skupinu (UI předá text z i18n). */
  functionName?: (f: ControlFunction) => string;
}

export function groupAddressCsv(p: Project, opts: GroupAddressCsvOptions = {}): string {
  const fnName = opts.functionName ?? ((f: ControlFunction) => FUNCTION_CS[f]);
  const floorName = (i: number) => {
    const id = p.floorOrder[i];
    return (id && p.floors[id]?.name) || String(i);
  };
  const functionGroup = (n: number) => {
    const f = FUNCTION_BY_GROUP[n];
    return f ? fnName(f) : String(n);
  };
  const [mainName, middleName] =
    p.groupAddressScheme === 'floorFunction'
      ? [floorName, functionGroup]
      : [functionGroup, floorName];
  const list = Object.values(p.groupAddresses)
    .map((g) => ({ g, a: parseGroupAddress(g.address) }))
    .filter((x): x is { g: GroupAddress; a: [number, number, number] } => x.a !== null)
    .sort((x, y) => x.a[0] - y.a[0] || x.a[1] - y.a[1] || x.a[2] - y.a[2]);
  const rows = [
    ['Group name', 'Address', 'Central', 'Unfiltered', 'Description', 'DatapointType', 'Security'],
  ];
  const descriptions = new Map<string, string[]>();
  for (const l of Object.values(p.controlLinks)) {
    const b = l.binding;
    if (!b) continue;
    const g = groupAddressOf(p, l.target, l.function);
    if (!g) continue;
    const d = p.devices[l.controllerId]!;
    const label = d.label.trim() || d.catalogCode + ' ' + d.id.slice(-8);
    const text = [
      label,
      'klávesa ' + b.key,
      b.long ? 'dlouhý stisk' : 'krátký stisk',
      keyNames[b.action] + (b.scene ? ' ' + b.scene : ''),
    ].join(' · ');
    descriptions.set(g.id, [...(descriptions.get(g.id) ?? []), text.replace(/[\r\n]+/g, ' ')]);
  }
  let main = -1;
  let middle = -1;
  for (const { g, a } of list) {
    if (a[0] !== main) {
      main = a[0];
      middle = -1;
      rows.push([mainName(main), `${main}/-/-`, '', '', '', '', 'Auto']);
    }
    if (a[1] !== middle) {
      middle = a[1];
      rows.push([middleName(middle), `${main}/${middle}/-`, '', '', '', '', 'Auto']);
    }
    rows.push([
      g.name,
      g.address,
      '',
      '',
      descriptions.get(g.id)?.join(' | ') ?? '',
      KNX_DPT[g.function],
      'Auto',
    ]);
  }
  return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}
