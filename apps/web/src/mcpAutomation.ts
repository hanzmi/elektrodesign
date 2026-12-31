import { type Command, type Id, type Project, createUlidGenerator } from '@ed/core';
import {
  type BulkField,
  type BulkValues,
  type ItemOf,
  type RemedyKind,
  type RoutingOptions,
  type StripSwapScope,
  bulkSource,
  cableChanges,
  circuitLabels,
  isExtraLowVoltage,
  isSwappable,
  planBulk,
  planDeviceSwap,
  planStripSwap,
  proposeCableRemedy,
  proposePhaseBalance,
  proposeRoutes,
  manualSocketCircuits,
  autoRouteSettings,
  proposeWiring,
  remedyAvailable,
  remedyState,
  routeAll,
  setPanelDeviceModel,
  stripSwapScopes,
  withoutSharedCorridors,
} from '@ed/electrical';
import { setRackDeviceModel } from '@ed/lowvoltage';
import { type AutoPipeOptions, proposePipes } from '@ed/services';
import i18n from './i18n';
import { pipePlanLines } from './serviceText';
import type { Proposal } from './mcpData';
import { metres, tableFor } from './editor/routing';
import { refusalOf } from './refusal';
import {
  bulkReason,
  bulkValueText,
  deviceCaption,
  remedyLines,
  warningText,
  wiringChangeText,
} from './proposalText';

/** Automatické návrhy z panelů editoru. Výpočet je společný, tady vzniká jen návrh ke schválení. */
const { t } = i18n;
const draft = (
  project: Project,
  commands: Command[],
  lines: string[],
  automation: boolean,
): Proposal => ({ project, commands, lines, automation, proposalId: crypto.randomUUID() });

function texts(p: Project, itemOf: ItemOf) {
  const category = (id: Id) => itemOf(p.devices[id]?.catalogCode ?? '')?.category ?? null;
  return {
    byCode: { get: (code: string) => itemOf(code) ?? undefined },
    labels: circuitLabels(p, category),
  };
}

export function circuits(
  p: Project,
  opts: RoutingOptions,
  { deviceIds }: { deviceIds?: string[] | undefined },
): Proposal {
  for (const id of deviceIds ?? [])
    if (!Object.hasOwn(p.devices, id)) throw Error('Neznámý prvek ' + id);
  const plan = proposeWiring(p, {
    ...opts,
    ids: createUlidGenerator(),
    functionName: (f) => t(`link.function.${f}`),
    ...(deviceIds ? { only: new Set(deviceIds as Id[]) } : {}),
  });
  const warnings = plan.warnings.map((w) => warningText(w, t));
  if (!plan.commands.length) throw Error([t('proposal.none'), ...warnings].join(' '));
  const { byCode, labels } = texts(p, opts.itemOf);
  const text = wiringChangeText(p, plan.preview, byCode, labels, t);
  return draft(p, plan.commands, [...warnings, ...plan.changes.map(text)], true);
}

export function phaseBalance(p: Project, itemOf: ItemOf): Proposal {
  const plan = proposePhaseBalance(p, { itemOf, ids: createUlidGenerator() });
  if (!plan.changes.length) throw Error(t('loads.nothing'));
  const w = (v: number) => String(Math.round(v));
  const state = (key: 'before' | 'after') => {
    const { building, main } = plan[key];
    const { L1, L2, L3 } = building.demand;
    return [
      `${t(`loads.${key}`)}: L1 ${w(L1)} W, L2 ${w(L2)} W, L3 ${w(L3)} W`,
      `${t('loads.imbalance')} ${w(building.imbalancePct)}`,
      `${t('loads.breaker')} ${main.recommendedA ?? '—'}`,
    ].join(' · ');
  };
  const lines = [state('before'), state('after')];
  const { gaps } = plan.after.main;
  if (gaps.length)
    lines.push(`${t('loads.incomplete')} ${gaps.map((g) => t(`loads.gap.${g}`)).join(', ')}`);
  lines.push(
    ...plan.changes.map((c) =>
      t('loads.change', { circuit: c.circuit, from: c.from ?? '—', to: c.to, w: w(c.demandW) }),
    ),
  );
  return draft(p, plan.commands, lines, true);
}

/** Stejný návrh tras potrubí jako v Kontrole rozvodů. */
export function pipes(
  p: Project,
  args: Omit<AutoPipeOptions, 'ids' | 'shaftUnitId'> & { shaftUnitId?: string | undefined },
): Proposal {
  const shaft = args.shaftUnitId;
  if (shaft && !Object.hasOwn(p.units, shaft)) throw Error('Neznámé zařízení ' + shaft);
  const plan = proposePipes(p, {
    ...args,
    shaftUnitId: (shaft ?? null) as Id | null,
    ids: createUlidGenerator(),
  });
  const name = (id: Id) => p.units[id]!.name || t(`services.kind.${p.units[id]!.kind}`);
  const lines = pipePlanLines(plan, name, t);
  if (!plan.commands.length) throw Error(lines.join(' '));
  return draft(p, plan.commands, lines, true);
}

/** Stejná náprava jako v Dimenzování, jednou volbou pro všechny nebo vyjmenované obvody. */
export function cableRemedy(
  p: Project,
  opts: RoutingOptions,
  { kind, circuits: only }: { kind: RemedyKind; circuits?: string[] | undefined },
): Proposal {
  const ids = createUlidGenerator();
  const today = remedyState(p, tableFor(p, opts).rows, opts);
  if (!today.remedies.length) throw Error(t('remedy.none'));
  for (const c of only ?? [])
    if (!today.remedies.some((r) => r.circuit === c))
      throw Error('Obvod ' + c + ' nemá kabel mimo meze.');
  const wanted = today.remedies.filter((r) => !only || only.includes(r.circuit));
  const refused = wanted
    .filter((r) => !remedyAvailable(r, kind))
    .map((r) => `${r.circuit}: ${t(`remedy.reason.${r[kind].reason!}`)}`);
  if (refused.length === wanted.length) throw Error(refused.join('\n'));
  let separated = null;
  if (kind === 'split') {
    const setting = withoutSharedCorridors(p, ids);
    const routes = proposeRoutes(setting.project, { ...opts, ids, routesOnly: true });
    separated = {
      state: remedyState(routes.preview, tableFor(routes.preview, opts).rows, opts),
      setting: setting.command,
      commands: routes.commands,
    };
  }
  const choices = new Map(wanted.map((r) => [r.key, kind]));
  const plan = proposeCableRemedy(today, choices, { ...opts, ids }, separated);
  const lines = [
    t('remedy.result', { before: plan.before, after: plan.after.over }),
    ...(plan.after.overLed ? [t('remedy.resultLed', { count: plan.after.overLed })] : []),
    ...refused,
    ...remedyLines(plan, t),
    t('remedy.check'),
  ];
  return { ...draft(p, plan.commands, lines, true), manualCommands: plan.manualCommands };
}

export function routeNetwork(
  p: Project,
  opts: RoutingOptions,
  manualSocketCircuit?: string,
  routesOnly = false,
): Proposal {
  if (routesOnly && manualSocketCircuit)
    throw Error('Samotné trasy nemohou změnit pořadí zásuvek.');
  if (manualSocketCircuit) {
    if (autoRouteSettings(p).topology !== 'chain')
      throw Error('Pro změnu pořadí zásuvek nastav průběžné zapojení (chain).');
    if (!manualSocketCircuits(p, opts).includes(manualSocketCircuit))
      throw Error(
        'Obvod ' +
          manualSocketCircuit +
          ' není jednoznačný nebo nemá vhodnou odemčenou ruční větev zásuvek.',
      );
  }
  const plan = proposeRoutes(p, {
    ...opts,
    ids: createUlidGenerator(),
    manualSocketCircuit,
    routesOnly,
  });
  const lines = plan.warnings.map((w) => warningText(w, t, 'autoRoute.warning.'));
  if (!plan.commands.length) throw Error([t('autoRoute.nothing'), ...lines].join(' '));
  const { added, removed, kept, rewired, connected, addedDevices } = plan;
  lines.push(t('autoRoute.summary', { added, removed, kept }));
  const change = cableChanges(routeAll(p, opts), routeAll(plan.preview, opts));
  lines.push(
    t('autoRoute.lengthChange', {
      before: metres(change.beforeMm),
      after: metres(change.afterMm),
      diff: metres(change.afterMm - change.beforeMm),
    }),
    t('autoRoute.affected', { count: change.list.length }),
  );
  if (manualSocketCircuit && !plan.manualOrder.length)
    lines.unshift(t('autoRoute.unchangedOrder', { circuit: manualSocketCircuit }));
  for (const order of plan.manualOrder) {
    lines.unshift(
      t('autoRoute.manualReview', order),
      order.before.join(' → '),
      order.after.join(' → '),
    );
  }
  if (rewired) lines.push(t('autoRoute.rewired', { count: rewired }));
  if (connected) lines.push(t('autoRoute.connected', { count: connected }));
  if (addedDevices.length)
    lines.push(t('autoRoute.addedDevices', { list: addedDevices.join(', ') }));
  if (plan.protection.length) {
    const { byCode, labels } = texts(p, opts.itemOf);
    lines.push(...plan.protection.map(wiringChangeText(p, plan.preview, byCode, labels, t)));
  }
  return { ...draft(p, plan.commands, lines, true), manualCommands: plan.manualCommands };
}

export function stripSwap(
  p: Project,
  itemOf: ItemOf,
  a: { deviceId: string; catalogCode: string; scope: StripSwapScope },
): Proposal {
  const strip = (code: string) => {
    const item = itemOf(code);
    return item?.led?.role === 'strip' && isExtraLowVoltage(item) ? item : null;
  };
  const id = a.deviceId as Id;
  const d = Object.hasOwn(p.devices, id) ? p.devices[id] : undefined;
  const from = d && strip(d.catalogCode);
  const to = strip(a.catalogCode);
  if (!from) throw Error('Neznámý LED pásek ' + id);
  if (d.locked) throw Error('Zamčeno: ' + id);
  if (!to) throw Error('Neznámý typ LED pásku ' + a.catalogCode);
  if (from.code === to.code) throw Error('Pásek už tento typ má.');
  const targets = stripSwapScopes(p, itemOf, id)[a.scope];
  const plan = planStripSwap(p, itemOf, targets, to.code);
  const { byCode, labels } = texts(p, itemOf);
  const name = (x: Id) => `${deviceCaption(p, x, byCode, labels)} (${x})`;
  const lines = plan.dropped.map(
    (x) => `${t('led.swap.dropped')} ${name(x.deviceId)}: ${t(`link.refusal.${x.reason}`)}`,
  );
  if (from.led!.voltageV !== to.led!.voltageV)
    lines.push(t('led.swap.voltage', { from: from.led!.voltageV, to: to.led!.voltageV }));
  if (plan.moved.length)
    lines.push(t('led.swap.moved', { names: plan.moved.map(name).join(', ') }));
  lines.push(...targets.map((x) => `${name(x)} → ${to.name}`));
  return draft(p, plan.commands, lines, false);
}

/** Výměna výrobku na místě: prvek výkresu, přístroj rozvaděče, nebo přístroj racku. */
export function replaceProduct(
  p: Project,
  itemOf: ItemOf,
  { id, code }: { id: string; code: string | null },
): Proposal {
  const own = <T>(map: Record<string, T>) => (Object.hasOwn(map, id) ? map[id] : undefined);
  const pd = own(p.panelDevices);
  const rd = own(p.rackDevices);
  if (pd ?? rd) {
    const { label, modelCode } = (pd ?? rd)!;
    if ((modelCode ?? null) === code) throw Error(t('picker.refusal.same'));
    const command = (pd ? setPanelDeviceModel : setRackDeviceModel)({
      id: id as Id,
      modelCode: code,
    });
    const refusal = refusalOf(p, command);
    if (refusal) throw Error(refusal);
    const line = `${label} (${id}): ${modelCode ?? t('dinProduct.none')} → ${code ?? t('dinProduct.none')}`;
    return draft(p, [command], [line], false);
  }
  const d = own(p.devices);
  if (!d) throw Error('Neznámý prvek nebo přístroj ' + id);
  if (code === null) throw Error('Prvek výkresu potřebuje kód z list_catalog.');
  const from = itemOf(d.catalogCode);
  if (from?.led?.role === 'strip' && !isSwappable(from))
    throw Error('LED pásek vymění preview_strip_swap.');
  const { command, refusal, kept } = planDeviceSwap(p, itemOf, d.id, code);
  if (!command) throw Error(t(`picker.refusal.${refusal!}`));
  const { byCode, labels } = texts(p, itemOf);
  return draft(
    p,
    [command],
    [
      `${deviceCaption(p, d.id, byCode, labels)} (${id}): ${from!.name} → ${itemOf(code)!.name}`,
      t('picker.deviceKept'),
      ...(kept.length
        ? [t('picker.ownKept', { list: kept.map((k) => t(`picker.own.${k}`)).join(', ') })]
        : []),
    ],
    false,
  );
}

/** Společné vlastnosti více prvků: stejný výpočet a důvody odmítnutí jako v editoru. */
export function bulkEdit(
  p: Project,
  itemOf: ItemOf,
  a: {
    deviceIds: string[];
    set?: object | undefined;
    copyFrom?: { deviceId: string; fields: BulkField[] } | undefined;
  },
): Proposal {
  for (const id of [...a.deviceIds, ...(a.copyFrom ? [a.copyFrom.deviceId] : [])])
    if (!Object.hasOwn(p.devices, id)) throw Error('Neznámý prvek ' + id);
  if (!a.set === !a.copyFrom) throw Error('Zadejte set, nebo copyFrom.');
  let values = (a.set ?? {}) as BulkValues;
  if (a.copyFrom) {
    const own = bulkSource(p, itemOf, a.copyFrom.deviceId as Id);
    const missing = a.copyFrom.fields.filter((f) => own[f] === undefined);
    if (missing.length)
      throw Error(
        'Zdrojový prvek nemá: ' + missing.map((f) => t(`bulkEdit.field.${f}`)).join(', '),
      );
    values = Object.fromEntries(a.copyFrom.fields.map((f) => [f, own[f]])) as BulkValues;
  }
  const plan = planBulk(p, itemOf, a.deviceIds as Id[], values);
  const { byCode, labels } = texts(p, itemOf);
  const name = (id: Id) => `${deviceCaption(p, id, byCode, labels)} (${id})`;
  if (plan.refused.length)
    throw Error(
      [
        t('bulkEdit.blocked'),
        ...plan.rows.flatMap((r) =>
          r.refusal ? [`${name(r.id)}: ${bulkReason(t, r.refusal)}`] : [],
        ),
      ].join('\n'),
    );
  if (!plan.commands.length) throw Error(t('bulk.unchanged'));
  const show = (f: BulkField, v: unknown) => bulkValueText(t, itemOf, f, v);
  return draft(
    p,
    plan.commands,
    [
      t('bulkEdit.changes', { count: plan.changed.length }),
      ...plan.rows
        .filter((r) => r.changes.length)
        .map(
          (r) =>
            `${name(r.id)}: ${r.changes
              .map(
                (c) =>
                  `${t(`bulkEdit.field.${c.field}`)} ${show(c.field, c.from)} → ${show(c.field, c.to)}`,
              )
              .join('; ')}`,
        ),
    ],
    false,
  );
}
