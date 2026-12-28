import type { CatalogItem } from '@ed/catalog';
import { type Id, type Project, createUlidGenerator } from '@ed/core';
import type { RoutingOptions } from '@ed/electrical';
import { alarmOpenings, alarmReport, proposeAlarm } from '@ed/lowvoltage';
import { alarmPowerFor } from './alarmPower';
import type { Proposal } from './mcpData';
import { page } from './mcpNetwork';

type ItemOf = (code: string) => CatalogItem | null;

/** Zabezpečení (EZS) pro MCP: přehled s nálezy. */
export function system(
  p: Project,
  itemOf: ItemOf,
  args: { offset: number; limit: number; panelId?: string | undefined },
) {
  const { units, partitions, zones, links, unlinked, withoutUnit } = alarmReport(p, itemOf);
  const { panelId } = args;
  if (panelId && !units.some((u) => u.id === panelId && u.panelId === null))
    throw Error('Neznámá ústředna ' + panelId);
  const mine = units.filter((u) => !panelId || (u.panelId ?? u.id) === panelId);
  const own = <T extends { panelId: Id }>(list: T[]) =>
    list.filter((x) => !panelId || x.panelId === panelId);
  return {
    units: mine,
    partitions: own(partitions),
    zones: own(zones),
    unlinked,
    withoutUnit,
    ...page(
      links.filter((l) => mine.some((u) => u.id === l.unitId)),
      args,
    ),
  };
}

/** Bilance zdrojů, výdrž baterií a otvory obvodových stěn. */
export function check(p: Project, itemOf: ItemOf, opts: RoutingOptions) {
  return {
    supplies: alarmPowerFor(p, opts.profile, itemOf).supplies,
    openings: alarmOpenings(p, itemOf),
  };
}

export function propose(
  p: Project,
  itemOf: ItemOf,
  args: { deviceIds?: string[] | undefined },
): Proposal {
  for (const x of args.deviceIds ?? [])
    if (!Object.hasOwn(p.devices, x)) throw Error('Neznámý prvek ' + x);
  const plan = proposeAlarm(p, {
    itemOf,
    ids: createUlidGenerator(),
    ...(args.deviceIds && { only: args.deviceIds as Id[] }),
  });
  const warnings = plan.warnings.map((w) =>
    w.code === 'noUnit' ? 'Chybí ústředna EZS.' : `Nezbyl vstup pro prvky: ${w.count}.`,
  );
  if (!plan.commands.length) throw Error(warnings.join(' ') || 'Zapojení EZS nevyžaduje změny.');
  const name = (deviceId: Id) => {
    const d = p.devices[deviceId]!;
    return d.label || itemOf(d.catalogCode)?.name || deviceId;
  };
  return {
    project: p,
    proposalId: crypto.randomUUID(),
    commands: plan.commands,
    lines: [
      ...warnings,
      ...plan.links.map((l) => {
        const zone = l.zoneId ? plan.preview.alarmZones[l.zoneId] : undefined;
        return [
          `${name(l.deviceId)} → ${plan.preview.alarmUnits[l.unitId]!.label}`,
          l.input === null ? l.connection : `vstup ${l.input + 1}`,
          zone && `zóna ${zone.number} ${zone.name}`,
        ]
          .filter(Boolean)
          .join(' · ');
      }),
    ],
    automation: true,
  };
}
