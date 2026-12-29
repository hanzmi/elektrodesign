import type { CatalogItem } from '@ed/catalog';
import type { ConnectionTarget, ControlTarget, Id, Project } from '@ed/core';
import { type ProposalChange, channelName, panelByDevice, terminalLabel } from '@ed/electrical';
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
