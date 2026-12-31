import {
  type Command,
  type CommandContext,
  type Id,
  type PanelDevice,
  type Project,
  type ProtectionGroup,
  canAutomationModify,
  execute,
} from '@ed/core';
import { cableSizing, cableSizingSettings } from './cable-sizing';
import { addPanelDevice, removePanelDevice, updatePanelDevice } from './connection-commands';
import { childrenIndex, traceToPanel } from './connections';
import { nextPanelDeviceLabel } from './labels';
import { channelBreaker } from './panel/supply';
import {
  type Proposal,
  type ProposalChange,
  type ProposalOptions,
  type ProposalWarning,
  breakerLoad,
  circuitKindOf,
} from './proposal';
import { cableTable } from './routing/table';

/**
 * Jištění v návrhu zapojení: hodnoty jističů, společné chrániče a přepěťová ochrana podle výchozích
 * hodnot, které potvrdil uživatel (`project.protectionDefaults`). Bez nich návrh nic nevyplní.
 *
 * Mění jen přístroje, které založil návrh. Ruční, zamčené, z importu a s vybraným výrobkem nechá
 * být. Jistič, který by nevyhověl příkonu nebo zatížitelnosti kabelu, zůstane bez hodnoty.
 */

const EPS = 1e-6;
const isBreaker = (pd: PanelDevice) => pd.kind === 'breaker' || pd.kind === 'rcbo';
/** Přístroj založený návrhem. Import zakládá také `auto`, ale vždy s výsledkem kontroly. */
export const isOurs = (pd: PanelDevice) =>
  canAutomationModify(pd) && pd.review === null && pd.confidence === null && !pd.modelCode;
const byLabel = (a: PanelDevice, b: PanelDevice) =>
  a.label.localeCompare(b.label, 'cs', { numeric: true }) || (a.id < b.id ? -1 : 1);

interface Need {
  pd: PanelDevice;
  /** Null = u prvku neznáme počet fází, jištění určí uživatel. */
  groups: ProtectionGroup[] | null;
  hasSocket: boolean;
  threePhase: boolean;
  watts: number;
}

/**
 * Nejmenší dovolený proud kabelů za každým jističem. Bez známého uložení nejvyšší hodnota z tabulky
 * pro daný průřez: víc kabel nesnese při žádném uložení. Neznámý průřez chybí.
 */
function weakestCable(p: Project, opts: ProposalOptions): Map<Id, number> {
  const out = new Map<Id, number>();
  const { ampacity } = cableSizingSettings(p);
  const { rows } = cableSizing(p, { ...opts, cables: cableTable(p, opts).rows });
  for (const r of rows) {
    if (r.kind !== 'mains') continue;
    const table = ampacity.filter(
      (a) =>
        a.material === r.material &&
        a.insulation === r.insulation &&
        a.sectionMm2 === r.sectionMm2 &&
        a.loadedCores === (r.phases === 3 ? 3 : 2),
    );
    const izA = r.load.izA ?? Math.max(...table.map((a) => a.izA));
    if (!(izA > 0)) continue;
    const t = traceToPanel(p, r.deviceId).terminal;
    const pd = t ? p.panelDevices[t.panelDeviceId] : undefined;
    const guard = pd?.kind === 'knxActuator' ? channelBreaker(p, pd, t!.channel) : pd;
    if (guard) out.set(guard.id, Math.min(out.get(guard.id) ?? Infinity, izA));
  }
  return out;
}

/** `only`: vyplnit jen tyto přístroje rozvaděče, ostatní nechat a SPD nepřidávat. */
export function proposeProtection(
  project: Project,
  opts: Omit<ProposalOptions, 'only'> & { only?: ReadonlySet<Id> },
): Proposal {
  const { only, ...base } = opts;
  const commands: Command[] = [];
  const changes: ProposalChange[] = [];
  const warnings: ProposalWarning[] = [];
  const ctx: CommandContext = { ids: opts.ids, actor: 'automation' };
  let state = project;
  const run = (cmd: Command) => {
    state = execute(state, cmd, ctx).state;
    commands.push(cmd);
  };
  const done = (): Proposal => ({ commands, changes, warnings, preview: state });

  const index = childrenIndex(project);
  const needs: Need[] = [];
  for (const pd of Object.values(project.panelDevices).sort(byLabel)) {
    if (!isBreaker(pd) || !isOurs(pd) || (only && !only.has(pd.id))) continue;
    // přívod podružného rozvaděče určuje uživatel
    if (Object.values(project.panels).some((x) => x.feedDeviceId === pd.id)) continue;
    const load = breakerLoad(project, pd, opts.itemOf, index);
    const groups = new Set<ProtectionGroup>();
    let hasSocket = false;
    let unknownPhases = false;
    for (const id of load.devices) {
      const item = opts.itemOf(project.devices[id]?.catalogCode ?? '');
      if (!item) continue;
      const kind = circuitKindOf(item);
      if (item.category === 'socket' || item.category === 'socket400') hasSocket = true;
      if (kind === 'own') {
        if (!item.electrical?.phases) unknownPhases = true;
        else groups.add(item.electrical.phases === 3 ? 'threePhase' : 'fixed');
      } else groups.add(kind);
    }
    // zdroj 12/24 V napájí LED osvětlení
    if (
      Object.values(project.panelDevices).some((o) => o.kind === 'dcSupply' && o.supplyId === pd.id)
    )
      groups.add('lighting');
    if (load.threePhase && !groups.has('threePhase')) {
      groups.clear();
      groups.add('threePhase');
    }
    if (!groups.size && !unknownPhases) continue;
    needs.push({
      pd,
      groups: unknownPhases ? null : [...groups],
      hasSocket,
      threePhase: load.threePhase,
      watts: load.watts,
    });
  }

  const set = project.protectionDefaults;
  if (!set) {
    const count = needs.filter((n) => n.pd.ratedCurrentA === null).length;
    if (count) warnings.push({ code: 'protectionMissing', params: { count } });
    return done();
  }

  // ---------------------------------------------------------------- jističe
  const cableA = needs.length ? weakestCable(project, base) : new Map<Id, number>();
  const cosPhi = cableSizingSettings(project).powerFactor ?? 1;
  const values = new Map<Id, Pick<PanelDevice, 'ratedCurrentA' | 'characteristic' | 'poles'>>();
  const manual: string[] = [];
  for (const n of needs) {
    if (!n.groups) {
      manual.push(n.pd.label);
      continue;
    }
    // smíšený obvod dostane nejmenší z hodnot svých druhů
    const picks = n.groups.map((g) => set.breakers[g]);
    if (picks.some((x) => !x)) continue;
    const pick = picks.reduce((a, b) => (b!.ratedCurrentA < a!.ratedCurrentA ? b : a))!;
    const poles = n.threePhase ? 3 : 1;
    const amps = n.watts / (project.voltageV * poles * cosPhi);
    const iz = cableA.get(n.pd.id);
    let ratedCurrentA: number | null = pick.ratedCurrentA;
    const round = (v: number) => Math.round(v * 10) / 10;
    const params = { label: n.pd.label, rating: pick.ratedCurrentA };
    if (amps > pick.ratedCurrentA + EPS) {
      warnings.push({ code: 'protectionLoad', params: { ...params, current: round(amps) } });
      ratedCurrentA = null;
    } else if (iz !== undefined && pick.ratedCurrentA > iz + EPS) {
      // nižší jistič z nápravy kabelů, který kabelu i příkonu vyhovuje, zůstane
      const now = n.pd.ratedCurrentA;
      if (now !== null && now < pick.ratedCurrentA && now <= iz + EPS && now >= amps - EPS)
        continue;
      warnings.push({ code: 'protectionCable', params: { ...params, current: round(iz) } });
      ratedCurrentA = null;
    }
    values.set(n.pd.id, { ratedCurrentA, characteristic: pick.characteristic, poles });
  }
  if (manual.length)
    warnings.push({ code: 'protectionPhases', params: { list: manual.join(', ') } });

  // ---------------------------------------------------------------- chrániče
  const rcdOf = new Map<Id, Id | null>();
  const rcd = set.rcd;
  if (rcd) {
    const { maxCircuits, groups, type } = rcd;
    const fields = {
      ratedCurrentA: rcd.ratedCurrentA,
      residualMa: rcd.residualMa,
      rcdType: type as string,
      poles: 4,
    };
    const under = needs.filter((n) => n.pd.kind === 'breaker');
    const wants = (n: Need) =>
      n.hasSocket || (n.groups?.some((g) => g === 'socket' || groups.includes(g)) ?? false);
    const usable = (d: PanelDevice | undefined, panelId: Id) =>
      d?.kind === 'rcd' &&
      d.panelId === panelId &&
      isOurs(d) &&
      (d.phases === null || d.phases.length === 3);
    const planned = new Set(under.map((n) => n.pd.id));
    const count = new Map<Id, number>();
    for (const pd of Object.values(project.panelDevices))
      if (isBreaker(pd) && pd.rcdId && !planned.has(pd.id))
        count.set(pd.rcdId, (count.get(pd.rcdId) ?? 0) + 1);
    const take = (n: Need, id: Id) => {
      rcdOf.set(n.pd.id, id);
      count.set(id, (count.get(id) ?? 0) + 1);
    };
    const free = (id: Id) => (count.get(id) ?? 0) < maxCircuits;
    const open: Need[] = [];
    for (const n of under) {
      const current = n.pd.rcdId ? project.panelDevices[n.pd.rcdId] : undefined;
      if (current && !usable(current, n.pd.panelId)) continue; // chránič vybral uživatel
      if (!wants(n)) rcdOf.set(n.pd.id, null);
      else if (current && free(current.id)) take(n, current.id);
      else open.push(n);
    }
    for (const n of open) {
      let target = Object.values(state.panelDevices)
        .filter((d) => usable(d, n.pd.panelId) && free(d.id))
        .sort(byLabel)[0]?.id;
      if (!target) {
        target = opts.ids.next();
        const { panelId } = n.pd;
        const label = nextPanelDeviceLabel(state, panelId, 'rcd');
        run(addPanelDevice({ id: target, panelId, kind: 'rcd', label, ...fields }));
        changes.push(added(state.panelDevices[target]!));
      }
      take(n, target);
    }
    // změněné výchozí hodnoty platí i pro dřív navržené chrániče
    for (const id of new Set(rcdOf.values())) {
      const d = id ? state.panelDevices[id]! : null;
      if (!d || only) continue;
      if (Object.entries(fields).every(([k, v]) => d[k as keyof typeof fields] === v)) continue;
      run(updatePanelDevice({ id: d.id, ...fields }));
      changes.push({ kind: 'protection', panelDeviceId: d.id });
    }
  }

  for (const { pd } of needs) {
    const next: Partial<PanelDevice> = { ...values.get(pd.id) };
    const guard = rcdOf.get(pd.id);
    if (guard !== undefined) next.rcdId = guard;
    if (Object.entries(next).every(([k, v]) => pd[k as keyof PanelDevice] === v)) continue;
    run(updatePanelDevice({ id: pd.id, ...next }));
    changes.push({ kind: 'protection', panelDeviceId: pd.id });
  }
  if (only) return done();

  if (rcd)
    for (const d of Object.values(state.panelDevices).sort(byLabel)) {
      if (d.kind !== 'rcd' || !isOurs(d)) continue;
      if (Object.values(state.panelDevices).some((o) => o.rcdId === d.id)) continue;
      run(removePanelDevice({ id: d.id }));
      changes.push({ kind: 'removePanelDevice', id: d.id, label: d.label });
    }

  // ---------------------------------------------------------------- přepěťová ochrana
  if (set.spd)
    for (const panel of Object.values(state.panels).sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const inside = Object.values(state.panelDevices).filter((d) => d.panelId === panel.id);
      if (panel.fedFrom !== null || !inside.length || inside.some((d) => d.kind === 'spd'))
        continue;
      const id = opts.ids.next();
      const label = nextPanelDeviceLabel(state, panel.id, 'spd');
      run(addPanelDevice({ id, panelId: panel.id, kind: 'spd', label }));
      changes.push(added(state.panelDevices[id]!));
    }
  return done();
}

const added = (pd: PanelDevice): ProposalChange => ({
  kind: 'addPanelDevice',
  id: pd.id,
  panelId: pd.panelId,
  label: pd.label,
  pdKind: pd.kind,
  channelType: null,
  channels: null,
});
