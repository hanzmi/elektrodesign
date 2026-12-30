import type { Id, Project } from '@ed/core';
import {
  type DeleteTarget,
  isDeletable,
  deletionOf,
  disconnectPanelDevice,
  panelDeviceConnections,
} from '@ed/electrical';
import i18n from './i18n';
import { NARROW, useLayoutStore } from './layout';
import { goTo, selectRack, useNavStore } from './navigate';
import { useProjectStore } from './store';

/** Akce výkresu, které potřebují stav editoru; nastaví je při startu. */
export const planActions = {
  duplicate: () => {},
  repeat: () => {},
};

/** Co teď smaže Delete, tlačítko i nabídka. */
export function selectedTargets(): DeleteTarget[] {
  const s = useProjectStore.getState();
  if (s.home) return [];
  if (s.mainView === 'panel')
    return s.panelSelection ? [{ kind: 'panelDevice', id: s.panelSelection }] : [];
  if (s.mainView === 'rack') {
    const { device: id, tab } = useNavStore.getState().rack;
    if (tab !== 'rack') return [];
    return id ? [{ kind: 'rackDevice', id }] : [];
  }
  if (s.mainView !== 'plan') return [];
  if (s.tool === 'equipment') return s.equipmentIds.map((id) => ({ kind: 'equipment', id }));
  if (s.multi.length) return s.multi.map((id) => ({ kind: 'device', id }));
  const { selection } = s;
  return selection && isDeletable(selection.kind)
    ? [{ kind: selection.kind, id: selection.id }]
    : [];
}

/** Proč smazání nejde; null = jde. */
export function removalRefusal(targets: readonly DeleteTarget[]): string | null {
  const { locked } = deletionOf(useProjectStore.getState().project, targets);
  return locked.length ? i18n.t('menu.locked') : null;
}

/**
 * Jediné mazání objektů: zamčené odmítne, na vybavenou skříň se zeptá a vše je jeden krok zpět.
 * Vrací, zda se mazalo.
 */
export function removeObjects(targets: readonly DeleteTarget[]): boolean {
  const s = useProjectStore.getState();
  const plan = deletionOf(s.project, targets);
  if (!plan.commands.length) return false;
  if (plan.locked.length) {
    useProjectStore.setState({ commandError: i18n.t('menu.locked') });
    return false;
  }
  if (plan.contents && !window.confirm(i18n.t('menu.contents', { count: plan.contents })))
    return false;
  s.batch(plan.commands, plan.label);
  const { project } = useProjectStore.getState();
  if (project === s.project) return false;
  if (s.panelSelection && !project.panelDevices[s.panelSelection]) s.setPanelSelection(null);
  const rack = useNavStore.getState().rack.device;
  if (rack && !project.rackDevices[rack]) selectRack(null);
  return true;
}
export const removeObject = (kind: DeleteTarget['kind'], id: Id) => removeObjects([{ kind, id }]);

/** Odpojení všech prvků z KNX aktoru pro detail i místní nabídku; null = není co odpojit. */
export function actuatorDisconnect(p: Project, id: Id) {
  if (p.panelDevices[id]?.kind !== 'knxActuator') return null;
  const { all, removable } = panelDeviceConnections(p, id);
  if (!all.length) return null;
  const kept = all.length - removable.length;
  return {
    label: i18n.t('panelDevice.disconnectAll', { amount: removable.length || all.length }),
    refusal: removable.length ? null : i18n.t('panelDevice.disconnectLocked'),
    hint: [
      i18n.t('panelDevice.disconnectHint'),
      ...(kept ? [i18n.t('panelDevice.disconnectKept', { amount: kept })] : []),
    ].join(' '),
    run: () => useProjectStore.getState().dispatch(disconnectPanelDevice({ panelDeviceId: id })),
  };
}

/** Uživatel mezitím přešel do panelu Kontroly nebo Nápověda; opožděný cíl mu fokus nesmí vzít. */
export const inSideSheet = () => !!document.activeElement?.closest('.findings-panel');

/** Jak dlouho čekat, než se detail vykreslí. */
const WAIT_MS = 3000;
/** Přenese fokus na záhlaví detailu vybraného objektu. */
export function focusDetail() {
  const until = performance.now() + WAIT_MS;
  const look = () => {
    const el = [...document.querySelectorAll<HTMLElement>('.app [data-detail]')].find(
      (x) => x.getClientRects().length > 0,
    );
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
      el.focus({ preventScroll: true });
    } else if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** Detail výběru ve výkresu: rozvaděč a rack ve svém pohledu, ostatní v panelu Vlastnosti. */
export function openPlanDetail(): boolean {
  const { selection, multi, equipmentIds, tool, project } = useProjectStore.getState();
  if (!selection && !multi.length && !(tool === 'equipment' && equipmentIds.length)) return false;
  if (selection?.kind === 'device' && !multi.length) {
    const own = (x: { deviceId: Id }) => x.deviceId === selection.id;
    const panel = Object.values(project.panels).find(own);
    const rack = Object.values(project.racks).find(own);
    if (panel) {
      goTo('panel', null, { panel: { id: panel.id, device: null, sub: 'front' } });
      return true;
    }
    if (rack) {
      goTo('rack', rack.id);
      return true;
    }
  }
  const { setOpen, setSheet } = useLayoutStore.getState();
  if (window.innerWidth < NARROW) setSheet('right');
  else setOpen('right', true);
  focusDetail();
  return true;
}
