import type { Id, Point } from '@ed/core';
import { outputUsage } from '@ed/electrical';
import { Menu, MenuDivider, MenuItem, MenuList, MenuPopover } from '@fluentui/react-components';
import type { TFunction } from 'i18next';
import { Fragment, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { pasteProperties, useBulkStore } from '../bulkEdit';
import { useCatalog } from '../catalog';
import {
  type ItemOf,
  goTo,
  openFound,
  openRelated,
  relatedLabel,
  relatedOf,
  selectRack,
  showCircuitInPlan,
  showDeviceInPlan,
  useNavStore,
} from '../navigate';
import {
  actuatorDisconnect,
  focusDetail,
  openPlanDetail,
  planActions,
  removalRefusal,
  removeObjects,
  selectedTargets,
} from '../objectActions';
import { modalOpen } from '../shortcuts';
import { useProjectStore } from '../store';
import { deviceCaption } from '../proposalText';
import { useCircuitLabels } from './circuit-labels';
import { equipmentAction } from './equipmentActions';

/** Nabídka pro výběr ve výkresu, nebo pro objekt řádku (`id`) v jiném pohledu. */
type Target = { place: 'plan' } | { place: 'list'; id: Id };
interface MenuState {
  at: Point;
  target: Target;
  /** Kam se po zavření vrátí fokus. */
  back: HTMLElement | null;
}
const useMenu = create<{ menu: MenuState | null }>(() => ({ menu: null }));
const show = (at: Point, target: Target) =>
  useMenu.setState({
    menu: {
      at,
      target,
      back: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    },
  });
export const openPlanMenu = (at: Point) => show(at, { place: 'plan' });

interface Item {
  key: string;
  label: string;
  run: () => void;
  keys?: string;
  refusal?: string | null;
  /** Začíná novou skupinu. */
  apart?: boolean;
}
interface Content {
  name: string;
  items: Item[];
}

/** Objekt, který řádek tabulky nebo přístroj ve schématu představuje. */
function rowObject(id: string) {
  const p = useProjectStore.getState().project;
  for (const kind of ['panelDevices', 'rackDevices', 'racks', 'devices'] as const)
    if (p[kind][id as Id]) return kind;
  return null;
}
const rowOf = (el: Element | null) => {
  const row = el?.closest('.main-area [data-entity]');
  const id = row?.getAttribute('data-entity')?.split(' ')[0];
  return row && id && rowObject(id) ? { row, id: id as Id } : null;
};

function removal(t: TFunction, targets = selectedTargets()): Item[] {
  if (!targets.length) return [];
  return [
    {
      key: 'delete',
      label: t(targets[0]!.kind === 'assembly' ? 'menu.split' : 'menu.remove'),
      keys: 'Delete',
      refusal: removalRefusal(targets),
      apart: true,
      run: () => void removeObjects(targets),
    },
  ];
}

/** Vložení vlastností jen otevře náhled. */
function paste(t: TFunction, itemOf: ItemOf, ids: Id[]): Item {
  const { source } = useBulkStore.getState();
  return {
    key: 'pasteProperties',
    label: t('bulkEdit.paste'),
    refusal: !source || ids.every((id) => id === source) ? t('bulkEdit.nothingCopied') : null,
    run: () => {
      pasteProperties((code) => itemOf(code) ?? null, ids);
      openPlanDetail();
    },
  };
}

function selectionMenu(t: TFunction, itemOf: ItemOf, caption: (id: Id) => string): Content | null {
  const s = useProjectStore.getState();
  const { project: p, selection, multi, tool } = s;
  if (tool === 'equipment') {
    const { equipmentIds, equipmentClipboard } = s;
    const one = equipmentIds.length === 1 ? p.equipment[equipmentIds[0]!] : null;
    const run = (key: string) => () => equipmentAction(key);
    return {
      name: one ? t(`equipment.${one.kind}`) : t('menu.many', { count: equipmentIds.length }),
      items: [
        { key: 'detail', label: t('menu.detail'), keys: 'Enter', run: openPlanDetail },
        ...(one ? [{ key: 'rotate', label: t('equipment.rotate'), run: run('rotate') }] : []),
        { key: 'copy', label: t('equipment.copy'), keys: 'Ctrl+C', run: run('c') },
        {
          key: 'paste',
          label: t('equipment.paste'),
          keys: 'Ctrl+V',
          refusal: equipmentClipboard ? null : t('menu.nothingCopied'),
          run: run('v'),
        },
        { key: 'duplicate', label: t('equipment.duplicate'), keys: 'Ctrl+D', run: run('d') },
        ...removal(t),
      ],
    };
  }
  const detail: Item = {
    key: 'detail',
    label: t('menu.detail'),
    keys: 'Enter',
    run: openPlanDetail,
  };
  if (multi.length)
    return {
      name: t('menu.many', { count: multi.length }),
      items: [
        detail,
        {
          key: 'duplicate',
          label: t('menu.duplicate'),
          keys: 'Ctrl+D',
          run: planActions.duplicate,
        },
        paste(t, itemOf, multi),
        ...removal(t),
      ],
    };
  if (!selection) return null;
  const { id, kind } = selection;
  const device = kind === 'device' ? p.devices[id] : null;
  const board = device && Object.values(p.panels).some((x) => x.deviceId === id);
  const rack = device && Object.values(p.racks).some((x) => x.deviceId === id);
  if (board) detail.label = t('menu.openPanel');
  if (rack) detail.label = t('menu.openRack');
  return {
    name:
      kind === 'device' || kind === 'cable'
        ? caption(id)
        : (kind === 'room' && p.rooms[id]?.name) || t(`menu.kind.${kind}`),
    items: [
      detail,
      ...(device
        ? [
            {
              key: 'connect',
              label: t(s.connectFor === id ? 'menu.disconnect' : 'link.open'),
              run: () => s.setConnectFor(s.connectFor === id ? null : id),
            },
            ...(itemOf(device.catalogCode)
              ? [{ key: 'repeat', label: t('menu.repeat'), run: planActions.repeat }]
              : []),
            {
              key: 'copyProperties',
              label: t('bulkEdit.copy'),
              run: () => useBulkStore.setState({ source: id }),
            },
            paste(t, itemOf, [id]),
          ]
        : []),
      ...relatedOf(p, selection, itemOf)
        // detail skříně už rozvaděč otevírá
        .filter((r) => !(board && r.kind === 'panel'))
        .map((r, i, all): Item => ({
          key: `related-${r.kind}`,
          label: relatedLabel(t, p, r, all),
          apart: i === 0,
          run: () => openRelated(r),
        })),
      ...removal(t),
    ],
  };
}

function rowMenu(
  t: TFunction,
  id: Id,
  itemOf: ItemOf,
  caption: (id: Id) => string,
): Content | null {
  const s = useProjectStore.getState();
  const p = s.project;
  switch (rowObject(id)) {
    case 'panelDevices': {
      const pd = p.panelDevices[id]!;
      const off = actuatorDisconnect(p, id);
      const used = [...new Set(outputUsage(p, id).flatMap((u) => u.devices))];
      return {
        name: `${p.panels[pd.panelId]?.label ?? ''}/${pd.label}`,
        items: [
          {
            key: 'detail',
            label: t('menu.detail'),
            run: () => {
              if (s.mainView === 'panel') s.setPanelSelection(id);
              else {
                openFound({ kind: 'circuit', id }, itemOf);
                // fokus patří detailu, ne řádku
                useNavStore.setState({ target: null });
              }
              focusDetail();
            },
          },
          ...(used.length
            ? [{ key: 'show', label: t('menu.show'), run: () => showCircuitInPlan(id, used) }]
            : []),
          ...(off
            ? [{ key: 'disconnectAll', label: off.label, refusal: off.refusal, run: off.run }]
            : []),
          ...removal(t, [{ kind: 'panelDevice', id }]),
        ],
      };
    }
    case 'rackDevices': {
      const d = p.rackDevices[id]!;
      return {
        name: `${p.racks[d.rackId]?.label ?? ''}/${d.label}`,
        items: [
          {
            key: 'detail',
            label: t('menu.detail'),
            run: () => {
              if (s.mainView === 'rack') selectRack(id);
              else goTo('rack', id);
              focusDetail();
            },
          },
          ...removal(t, [{ kind: 'rackDevice', id }]),
        ],
      };
    }
    case 'racks': {
      const rack = p.racks[id]!;
      return {
        name: rack.label,
        items: [
          {
            key: 'show',
            label: t('menu.show'),
            run: () => showDeviceInPlan(rack.deviceId, id),
          },
        ],
      };
    }
    case 'devices':
      return {
        name: caption(id),
        items: [
          { key: 'show', label: t('menu.show'), run: () => showDeviceInPlan(id, id) },
          ...relatedOf(p, { kind: 'device', id }, itemOf).map((r, i, all): Item => ({
            key: `related-${r.kind}`,
            label: relatedLabel(t, p, r, all),
            apart: i === 0,
            run: () => openRelated(r),
          })),
        ],
      };
    default:
      return null;
  }
}

const MENU_KEY = (e: KeyboardEvent) => e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);
/** Podržení prstu, po kterém se nabídka otevře, a o kolik se smí pohnout. */
const HOLD_MS = 550;
const HOLD_PX = 10;
const control = 'a, button, input, select, textarea, label, summary, [contenteditable="true"]';

/** Místní nabídka vybraného objektu (#152): pravé tlačítko, klávesa nabídky i podržení prstu. */
export function ObjectMenu() {
  const { t } = useTranslation();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const menu = useMenu((s) => s.menu);
  const project = useProjectStore((s) => s.project);
  const itemOf: ItemOf = (code) => byCode.get(code);
  const caption = (id: Id) => deviceCaption(project, id, byCode, labels);
  const contentOf = (target: Target) =>
    target.place === 'plan'
      ? selectionMenu(t, itemOf, caption)
      : rowMenu(t, target.id, itemOf, caption);

  // posluchače zůstávají při překreslení, jinak by se podržení prstu přerušilo
  const latest = useRef(contentOf);
  useEffect(() => {
    latest.current = contentOf;
  });
  useEffect(() => {
    let byKey = 0;
    const listMenu = (el: Element | null, at?: Point) => {
      const found = rowOf(el);
      if (!found || modalOpen()) return false;
      const box = (el ?? found.row).getBoundingClientRect();
      show(at ?? { x: box.left + 8, y: box.bottom }, { place: 'list', id: found.id });
      return true;
    };
    const onContext = (e: MouseEvent) => {
      // klávesa už nabídku otevřela, prohlížeč posílá totéž ještě jednou
      if (performance.now() - byKey < 700) return e.preventDefault();
      const el = e.target instanceof Element ? e.target : null;
      if (e.defaultPrevented || el?.closest('input, textarea, a')) return;
      if (listMenu(el, { x: e.clientX, y: e.clientY })) e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      if (!MENU_KEY(e) || e.defaultPrevented) return;
      if (!listMenu(document.activeElement)) return;
      byKey = performance.now();
      e.preventDefault();
    };
    const onDouble = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      const found = !el?.closest(control) && rowOf(el);
      if (!found || modalOpen()) return;
      window.getSelection()?.removeAllRanges();
      latest.current({ place: 'list', id: found.id })?.items[0]?.run();
    };

    // iOS a některé tablety samy contextmenu po podržení neposílají
    let timer = 0;
    let from: Point | null = null;
    const stop = () => {
      window.clearTimeout(timer);
      from = null;
    };
    const down = (e: PointerEvent) => {
      stop();
      const el = e.target;
      if (e.pointerType !== 'touch' || !e.isPrimary || !(el instanceof Element)) return;
      if (!el.closest('canvas, [data-entity]') || el.closest('input, textarea')) return;
      from = { x: e.clientX, y: e.clientY };
      timer = window.setTimeout(() => {
        const at = from!;
        stop();
        if (useMenu.getState().menu) return;
        el.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: at.x,
            clientY: at.y,
            button: 2,
          }),
        );
        if (!useMenu.getState().menu) return;
        // zvednutí prstu už nesmí kliknout na to, co je pod nabídkou
        const swallow = (c: MouseEvent) => {
          if (Math.hypot(c.clientX - at.x, c.clientY - at.y) > HOLD_PX * 2) return;
          c.preventDefault();
          c.stopPropagation();
        };
        const release = () =>
          window.setTimeout(() => window.removeEventListener('click', swallow, true), 400);
        window.addEventListener('click', swallow, true);
        window.addEventListener('pointerup', release, { once: true });
        window.addEventListener('pointercancel', release, { once: true });
      }, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > HOLD_PX) stop();
    };
    window.addEventListener('contextmenu', onContext);
    window.addEventListener('keydown', onKey);
    window.addEventListener('dblclick', onDouble);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', stop, true);
    window.addEventListener('pointercancel', stop, true);
    return () => {
      stop();
      window.removeEventListener('contextmenu', onContext);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('dblclick', onDouble);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', stop, true);
      window.removeEventListener('pointercancel', stop, true);
    };
  }, []);

  const content = menu && contentOf(menu.target);
  if (!menu || !content) return null;
  const close = () => {
    useMenu.setState({ menu: null });
    requestAnimationFrame(() => {
      const el = document.activeElement;
      if ((!el || el === document.body) && menu.back?.isConnected)
        menu.back.focus({ preventScroll: true });
    });
  };
  const { x, y } = menu.at;
  return (
    <Menu
      open
      onOpenChange={(_, d) => {
        if (!d.open) close();
      }}
      positioning={{
        target: { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) },
        position: 'below',
        align: 'start',
      }}
    >
      <MenuPopover className="object-menu" data-testid="object-menu">
        <div className="object-menu-name">{content.name}</div>
        <MenuList aria-label={t('menu.title', { name: content.name })}>
          {content.items.map((i) => (
            <Fragment key={i.key}>
              {i.apart && <MenuDivider />}
              <MenuItem
                disabled={!!i.refusal}
                {...(i.refusal && { subText: i.refusal })}
                {...(i.keys && { secondaryContent: i.keys })}
                className={i.key === 'delete' ? 'danger' : ''}
                data-testid={`menu-${i.key}`}
                onClick={() => {
                  close();
                  i.run();
                }}
              >
                {i.label}
              </MenuItem>
            </Fragment>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
