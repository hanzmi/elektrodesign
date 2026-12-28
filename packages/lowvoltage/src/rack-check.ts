import type { CatalogItem } from '@ed/catalog';
import type { Id, Project, RackDevice } from '@ed/core';
import { poeReport } from './cabling';
import { rackModels } from './unifi';

/** Kontrola racku: hloubka, tepelná bilance, UPS a doba zálohy podle údajů výrobců. */

export type RackStatus = 'ok' | 'over' | 'unknown';

/** Přístroje bez vlastního příkonu. */
const PASSIVE: readonly RackDevice['kind'][] = ['patchPanel', 'shelf', 'pdu', 'tvSplitter'];

const round = (n: number) => Math.round(n * 100) / 100;

export function rackCheck(
  p: Project,
  rackId: Id,
  itemOf: (code: string) => CatalogItem | null,
  poe = poeReport(p, itemOf),
) {
  const rack = p.racks[rackId]!;
  const models = new Map(rackModels(p).map((m) => [m.code, m]));
  const rows = Object.values(p.rackDevices)
    .filter((d) => d.rackId === rackId)
    .sort((a, b) => a.positionU - b.positionU)
    .map((d) => {
      const model = d.modelCode ? models.get(d.modelCode) : undefined;
      return {
        d,
        model,
        depthMm: d.depthMm ?? model?.depthMm ?? null,
        powerW: d.powerW ?? model?.powerW ?? null,
      };
    });
  /** Prokázané překročení platí i bez zbylých údajů, vyhovění jen se všemi. */
  const verdict = (need: number, have: number | null, missing: string[]): RackStatus =>
    have !== null && need > have ? 'over' : have === null || missing.length ? 'unknown' : 'ok';

  const noDepth = rows.filter((x) => x.depthMm === null).map((x) => x.d.label);
  const needMm = Math.max(0, ...rows.map((x) => x.depthMm ?? 0));

  // vlastní ztrátu UPS a RPS listy neuvádějí, patří mezi chybějící údaje
  const powered = rows.filter((x) => !PASSIVE.includes(x.d.kind));
  const noPower = powered.filter((x) => x.powerW === null).map((x) => x.d.label);
  const heatW = round(powered.reduce((s, x) => s + (x.powerW ?? 0), 0));
  const maxHeatW = rack.maxHeatW ?? null;

  const poeRows = poe.filter((r) => p.rackDevices[r.switchId]?.rackId === rackId);
  const noPoe = poeRows.filter((r) => r.demandW === null).map((r) => r.label);
  const poeW = round(poeRows.reduce((s, r) => s + (r.demandW ?? 0), 0));

  const units = rows.filter((x) => x.d.kind === 'ups');
  const spec = units.length === 1 ? units[0]!.model?.ups : undefined;
  const loadW = round(
    powered.filter((x) => x.d.kind !== 'ups').reduce((s, x) => s + (x.powerW ?? 0), 0) + poeW,
  );
  const noLoad = [
    ...powered.filter((x) => x.d.kind !== 'ups' && x.powerW === null).map((x) => x.d.label),
    ...noPoe.map((l) => l + ' PoE'),
  ];
  const upsStatus = verdict(loadW, spec?.maxW ?? null, noLoad);
  // výrobce uvádí dobu jen pro některé zátěže; menší zátěž vydrží aspoň tak dlouho
  const point = spec?.runtimes.filter((r) => r.loadW >= loadW).sort((a, b) => a.loadW - b.loadW)[0];
  return {
    rackId,
    label: rack.label,
    depth: {
      status: verdict(needMm, rack.depthMm, noDepth),
      needMm,
      haveMm: rack.depthMm,
      missing: noDepth,
    },
    heat: {
      status: verdict(heatW, maxHeatW, noPower),
      heatW,
      maxW: maxHeatW,
      missing: noPower,
    },
    /** Výkon odevzdaný z racku přes PoE, W; teplo z něj vzniká u prvků. */
    poeW,
    ups: units.length
      ? {
          status: upsStatus,
          labels: units.map((x) => x.d.label),
          loadW,
          maxW: spec?.maxW ?? null,
          missing: noLoad,
          runtime: upsStatus === 'ok' && point ? { ...point } : null,
        }
      : null,
    /** Stolní přístroje bez úchytů, když v racku není police. */
    needsShelf: rows.some((x) => x.d.kind === 'shelf')
      ? []
      : rows.filter((x) => x.model?.desktop).map((x) => x.d.label),
  };
}
