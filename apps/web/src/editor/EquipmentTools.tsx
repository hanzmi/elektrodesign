import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LinkRegular,
  ZoomInRegular,
  CopyRegular,
  DeleteRegular,
  SquareMultipleRegular,
  ClipboardPasteRegular,
  ArrowRotateClockwiseRegular,
} from '@fluentui/react-icons';
import type { Point } from '@ed/core';
import { useProjectStore } from '../store';
import { equipmentAction } from './equipmentActions';
import { type Box, placeToolbar } from './toolbarPlacement';

export function EquipmentTools({
  points,
  width,
  height,
  menu,
  close,
  device,
  clearance = 22,
  avoid = [],
}: {
  /** Kolik px pod body zabírá značka s popisky, aby je lišta nezakryla. */
  clearance?: number;
  /** Kóty na obrazovce (px), které lišta nesmí zakrýt. */
  avoid?: Box[];
  device?: { single: boolean; canRepeat: boolean; connected: boolean; run: (key: string) => void };
  points: Point[];
  width: number;
  height: number;
  menu: Point | null;
  close: () => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const { equipmentIds, equipmentClipboard } = useProjectStore();
  useEffect(() => {
    if (!menu) return;
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('wheel', outside, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('wheel', outside, true);
    };
  }, [menu, close]);
  const commands = device
    ? [
        ...(!device.single
          ? [{ key: 'duplicate', label: t('bulk.duplicate'), icon: CopyRegular }]
          : []),
        ...(device.single && device.canRepeat
          ? [{ key: 'repeat', label: t('deviceTools.repeat'), icon: CopyRegular }]
          : []),
        ...(device.single
          ? [
              {
                key: 'connect',
                label: t(device.connected ? 'deviceTools.hide' : 'link.open'),
                icon: LinkRegular,
              },
            ]
          : []),
        { key: 'zoom', label: t('protect.show'), icon: ZoomInRegular },
        { key: 'delete', label: t('action.delete'), icon: DeleteRegular },
      ]
    : [
        { key: 'rotate', label: t('equipment.rotate'), icon: ArrowRotateClockwiseRegular },
        { key: 'c', label: t('equipment.copy'), icon: CopyRegular },
        { key: 'v', label: t('equipment.paste'), icon: ClipboardPasteRegular },
        { key: 'd', label: t('equipment.duplicate'), icon: SquareMultipleRegular },
        { key: 'delete', label: t('action.delete'), icon: DeleteRegular },
      ].filter(
        (cmd) => (cmd.key !== 'rotate' || equipmentIds.length === 1) && (cmd.key !== 'v' || menu),
      );
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  if (!menu && (right < 0 || left > width || top > height || bottom < 0)) return null;
  const w = menu ? 225 : commands.length * 35 + 10;
  const h = menu ? commands.length * 35 + 10 : 44;
  const { x, y } =
    menu ??
    placeToolbar({ left, right, top, bottom }, { w, h }, { width, height }, clearance, avoid);
  return (
    <div
      ref={ref}
      className={'equipment-tools' + (menu ? ' context' : '')}
      role={menu ? 'group' : 'toolbar'}
      aria-label={t(device ? 'tool.device' : 'tool.equipment')}
      data-testid={(device ? 'device' : 'equipment') + (menu ? '-menu' : '-toolbar')}
      style={{
        left: Math.max(5, Math.min(x, width - w - 5)),
        top: Math.max(5, Math.min(y, height - h - 5)),
      }}
    >
      {commands.map(({ key, label, icon: Icon }) => (
        <button
          type="button"
          key={key}
          title={label}
          aria-label={label}
          disabled={key === 'v' && !equipmentClipboard}
          onClick={() => {
            close();
            if (device) device.run(key);
            else equipmentAction(key);
          }}
        >
          <Icon fontSize={19} />
          {menu && label}
        </button>
      ))}
    </div>
  );
}
