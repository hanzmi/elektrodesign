import { EQUIPMENT_TYPES, type Equipment } from '@ed/core';
import { equipmentZone, removeEquipment, saveEquipment, equipmentSizes } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { useProjectStore } from '../store';
import { NumberField } from './fields';

function Item({ e }: { e: Equipment }) {
  const { t } = useTranslation();
  const { dispatch, requestFocus, setTool, project } = useProjectStore();
  const [gap, setGap] = useState(0);
  const name = t('equipment.' + e.kind);
  return (
    <details data-testid="equipment-item">
      <summary>
        {name} · {e.widthMm} × {e.heightMm} mm
      </summary>
      {(['x', 'y', 'widthMm', 'heightMm'] as const).map((k) => (
        <NumberField
          key={k}
          label={t('protect.' + k)}
          value={e[k]}
          onCommit={(v) => dispatch(saveEquipment({ ...e, [k]: v }))}
        />
      ))}
      <button onClick={() => requestFocus([e, { x: e.x + e.widthMm, y: e.y + e.heightMm }])}>
        {t('protect.show')}
      </button>
      <button
        onClick={() =>
          dispatch(
            saveEquipment({
              ...e,
              x: e.x + (e.widthMm - e.heightMm) / 2,
              y: e.y + (e.heightMm - e.widthMm) / 2,
              widthMm: e.heightMm,
              heightMm: e.widthMm,
            }),
          )
        }
      >
        {t('equipment.rotate')}
      </button>
      <button onClick={() => dispatch(removeEquipment({ id: e.id }))}>{t('action.delete')}</button>
      <NumberField
        label={t('equipment.gap')}
        value={gap}
        onCommit={(v) => setGap(Math.max(0, v))}
      />
      <p>{t('equipment.note')}</p>
      <button
        data-testid="equipment-zone"
        className="room-trigger"
        onClick={() => {
          const names = new Set(Object.values(project.protectionZones).map((z) => z.name));
          let n = 1;
          while (names.has(name + ' ' + n)) n++;
          dispatch(equipmentZone(e, name + ' ' + n, gap));
          if (!useProjectStore.getState().commandError) setTool('protect');
        }}
      >
        {t('equipment.zone')}
      </button>
    </details>
  );
}
export function EquipmentPanel() {
  const { t } = useTranslation();
  const { project, floorId, equipmentKind, setEquipmentKind } = useProjectStore();
  return (
    <section className="furnish">
      <div>
        {EQUIPMENT_TYPES.map((k) => (
          <button
            key={k}
            data-testid={'equip-' + k}
            aria-pressed={equipmentKind === k}
            onClick={() => setEquipmentKind(k)}
          >
            {t('equipment.' + k)}
            <small>{equipmentSizes[k].join(' × ')}</small>
          </button>
        ))}
      </div>
      <p>{t('equipment.hint')}</p>
      {Object.values(project.equipment)
        .filter((e) => e.floorId === floorId)
        .reverse()
        .map((e) => (
          <Item key={e.id} e={e} />
        ))}
    </section>
  );
}
