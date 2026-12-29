import { useTranslation } from 'react-i18next';
import {
  LinkRegular,
  ZoomInRegular,
  CopyRegular,
  DeleteRegular,
  SquareMultipleRegular,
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
}) {
  const { t } = useTranslation();
  const equipmentIds = useProjectStore((s) => s.equipmentIds);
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
        { key: 'd', label: t('equipment.duplicate'), icon: SquareMultipleRegular },
        { key: 'delete', label: t('action.delete'), icon: DeleteRegular },
      ].filter((cmd) => cmd.key !== 'rotate' || equipmentIds.length === 1);
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  if (right < 0 || left > width || top > height || bottom < 0) return null;
  const w = commands.length * 35 + 10;
  const h = 44;
  const { x, y } = placeToolbar(
    { left, right, top, bottom },
    { w, h },
    { width, height },
    clearance,
    avoid,
  );
  return (
    <div
      className="equipment-tools"
      role="toolbar"
      aria-label={t(device ? 'tool.device' : 'tool.equipment')}
      data-testid={(device ? 'device' : 'equipment') + '-toolbar'}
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
          onClick={() => {
            if (device) device.run(key);
            else equipmentAction(key);
          }}
        >
          <Icon fontSize={19} />
        </button>
      ))}
    </div>
  );
}
