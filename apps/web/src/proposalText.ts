import type { CatalogItem } from '@ed/catalog';
import type { ConnectionTarget, ControlTarget, Device, Id, Project } from '@ed/core';
import {
  type BulkField,
  type BulkRow,
  type CableRemedyPlan,
  type ProposalChange,
  channelName,
  panelByDevice,
  terminalLabel,
} from '@ed/electrical';
import type { TFunction } from 'i18next';

/** Texty automatických návrhů, stejné pro panely v aplikaci i pro odpovědi MCP. */
type Items = Pick<ReadonlyMap<string, CatalogItem>, 'get'>;

/** Název centrálního povelu nebo sady scén. */
export const functionName = (p: Pick<Project, 'knxFunctions'>, id: Id): string => {
  const f = p.knxFunctions[id];
  return f && 'name' in f ? f.name : '?';
};

/** Krátký popis prvku: štítek obvodu / označení / název položky. */
export function deviceCaption(
  p: Project,
  id: Id,
  byCode: Items,
  labels: ReadonlyMap<Id, string>,
): string {
  const d = p.devices[id];
  if (!d) return '?';
  const name = byCode.get(d.catalogCode)?.name ?? d.catalogCode;
  const panel = panelByDevice(p, id);
  const tag = panel?.label || labels.get(id) || d.label;
  return tag ? `${tag} · ${name}` : name;
}

/** Upozornění návrhu; vlastní text oblasti má přednost před společným. */
export const warningText = (
  w: { code: string; params: Record<string, string | number> },
  t: TFunction,
  own = 'proposal.warning.',
): string =>
  t([own + w.code, 'proposal.warning.' + w.code], {
    ...w.params,
    kind: w.params['kind'] ? t(`proposal.kind.${w.params['kind']}`) : undefined,
    reason: w.params['reason'] ? t(`autoRoute.reason.${w.params['reason']}`) : undefined,
  });

/** Popis změn návrhu zapojení. `preview` je stav po přijetí návrhu. */
export function wiringChangeText(
  p: Project,
  preview: Project,
  byCode: Items,
  labels: ReadonlyMap<Id, string>,
  t: TFunction,
) {
  const caption = (id: Id) => deviceCaption(p, id, byCode, labels);
  const pdLabel = (id: Id) => {
    const pd = p.panelDevices[id] ?? preview.panelDevices[id];
    const panel = pd ? (p.panels[pd.panelId] ?? null) : null;
    return pd ? `${panel?.label ?? '?'}/${pd.label}` : '?';
  };
  const targetText = (to: ConnectionTarget | ControlTarget) => {
    if (to.kind === 'device') return caption(to.deviceId);
    if (to.kind === 'function') return functionName(preview, to.functionId);
    const label = terminalLabel(preview, {
      panelDeviceId: to.panelDeviceId,
      channel: to.channel,
    });
    // LED pásek zabírá kanál na každou barvu
    const more = 'more' in to && to.more ? to.more.map(channelName) : [];
    return [label, ...more].join('+');
  };

  return (c: ProposalChange): string => {
    switch (c.kind) {
      case 'connect':
        return c.from
          ? t('proposal.change.reconnect', {
              device: caption(c.deviceId),
              from: targetText(c.from),
              to: targetText(c.to),
            })
          : t('proposal.change.connect', { device: caption(c.deviceId), to: targetText(c.to) });
      case 'addPanelDevice':
        return t('proposal.change.addPanelDevice', {
          label: pdLabel(c.id),
          kind: c.channelType
            ? t(`panelDevice.channelType.${c.channelType}`)
            : t(`panelDevice.kind.${c.pdKind}`),
        });
      case 'supply':
        return t('proposal.change.supply', {
          label: pdLabel(c.panelDeviceId),
          supply: pdLabel(c.supplyId),
        });
      case 'protection': {
        const pd = preview.panelDevices[c.panelDeviceId];
        const rcd = pd?.rcdId ? preview.panelDevices[pd.rcdId] : undefined;
        const parts = [
          pd?.ratedCurrentA
            ? `${pd.characteristic ?? ''}${pd.ratedCurrentA} A`
            : t('proposal.change.noRating'),
          pd?.residualMa ? `${pd.residualMa} mA` : '',
          rcd ? t('proposal.change.underRcd', { rcd: rcd.label }) : '',
        ];
        return `${pdLabel(c.panelDeviceId)}: ${parts.filter(Boolean).join(', ')}`;
      }
      case 'removePanelDevice':
        return t('proposal.change.removePanelDevice', { label: c.label });
      case 'addControlLink':
      case 'removeControlLink':
        return t(`proposal.change.${c.kind}`, {
          controller: caption(c.controllerId),
          target: targetText(c.target),
        });
      case 'phase':
        return t('proposal.change.phase', { label: pdLabel(c.panelDeviceId), phase: c.phase });
      case 'addBusLine':
        return t('proposal.change.addBusLine', { address: `${c.area}.${c.line}` });
      case 'busMember': {
        const line = preview.busLines[c.lineId];
        return t('proposal.change.busMember', {
          member:
            c.member.kind === 'device'
              ? caption(c.member.deviceId)
              : pdLabel(c.member.panelDeviceId),
          address: line ? `${line.area}.${line.line}.${c.index}` : `?.${c.index}`,
        });
      }
      case 'groupAddress':
        return t('proposal.change.groupAddress', { address: c.address, name: c.name });
      case 'removeGroupAddress':
        return t('proposal.change.removeGroupAddress', { address: c.address });
    }
  };
}

/** Hodnota společné vlastnosti čitelně, stejně v editoru i v návrhu MCP. */
export function bulkValueText(
  t: TFunction,
  itemOf: (code: string) => CatalogItem | null,
  field: BulkField,
  v: unknown,
): string {
  if (field === 'cableEntry') return t(`entry.${(v as string | null) ?? 'auto'}`);
  if (v === null || v === undefined)
    return t(
      field === 'installMode'
        ? 'bulkEdit.byProject'
        : field === 'light'
          ? 'bulkEdit.byProduct'
          : 'bulkEdit.none',
    );
  const n = (x: number) => x.toLocaleString('cs-CZ');
  switch (field) {
    case 'heightMm':
      return `${n(v as number)} mm`;
    case 'installMode':
      return t(`installMode.${v as string}`);
    case 'socketLoad':
      return t(`socketLoad.type.${v as string}`);
    case 'light': {
      const l = v as NonNullable<Device['light']>;
      return `${n(l.watts)} W, ${n(l.lumens)} lm, ${n(l.beamDeg)}°`;
    }
    case 'catalogCode':
      return itemOf(v as string)?.name ?? (v as string);
  }
}
export const bulkReason = (t: TFunction, r: NonNullable<BulkRow['refusal']>): string =>
  t([`bulkEdit.refusal.${r.reason}`, `picker.refusal.${r.reason}`], {
    field: r.field ? t(`bulkEdit.field.${r.field}`) : '',
  });

const amps = (v: number) => String(v).replace('.', ',');
/** Seznam změn nápravy přetížených kabelů. */
export const remedyLines = (plan: Pick<CableRemedyPlan, 'split' | 'changes'>, t: TFunction) => [
  ...(plan.split ? [t('remedy.splitChange')] : []),
  ...plan.changes.map((c) =>
    c.kind === 'section'
      ? t('remedy.sectionChange', { id: c.id, from: c.from, to: c.to })
      : t('remedy.breakerChange', { circuit: c.circuit, from: amps(c.fromA), to: amps(c.toA) }),
  ),
];
