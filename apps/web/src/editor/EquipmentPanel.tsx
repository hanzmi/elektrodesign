import { Thumbnail } from './Furniture';
import { EQUIPMENT_TYPES, type Equipment } from '@ed/core';
import {
  arrangeEquipment,
  type EquipmentLayout,
  copyEquipment,
  pasteEquipment,
  equipmentZone,
  removeEquipment,
  saveEquipment,
  equipmentSizes,
} from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useState, useEffect } from 'react';
import { useProjectStore } from '../store';
import { NumberField } from './fields';

function Item({ e, active = false }: { e: Equipment; active?: boolean }) {
  const { t } = useTranslation();
  const { dispatch, requestFocus, setTool, project } = useProjectStore();
  const [linked, setLinked] = useState(false);
  const [gap, setGap] = useState(0);
  const name = t('equipment.' + e.kind);
  return (
    <details open={active} data-testid="equipment-item">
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
              turns: ((e.turns ?? 0) + 1) % 4,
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
      <label>
        <input type="checkbox" checked={linked} onChange={(ev) => setLinked(ev.target.checked)} />
        {t('equipment.link')}
      </label>
      <p>{t(linked ? 'equipment.linkNote' : 'equipment.note')}</p>
      <button
        data-testid="equipment-zone"
        className="room-trigger"
        onClick={() => {
          const names = new Set(Object.values(project.protectionZones).map((z) => z.name));
          let n = 1;
          while (names.has(name + ' ' + n)) n++;
          dispatch(equipmentZone(e, name + ' ' + n, gap, linked));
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
  const {
    project,
    floorId,
    equipmentKind,
    equipmentIds,
    equipmentClipboard,
    dispatch,
    requestFocus,
  } = useProjectStore();
  const selectedEquipment = equipmentIds[0];
  function action(key: string) {
    if (!floorId) return;
    const clip = key === 'v' ? equipmentClipboard : copyEquipment(project, equipmentIds);
    if (!clip?.items.length) return;
    if (key === 'c') {
      useProjectStore.setState({ equipmentClipboard: clip });
      return;
    }
    dispatch(pasteEquipment({ clip, floorId }));
    const added = Object.values(useProjectStore.getState().project.equipment).filter(
      (item) => !project.equipment[item.id],
    );
    if (!added.length) return;
    useProjectStore.setState({
      placingEquipment: false,
      equipmentIds: added.map((item) => item.id),
    });
    requestFocus(added.flatMap((e) => [e, { x: e.x + e.widthMm, y: e.y + e.heightMm }]));
  }
  useEffect(() => {
    function handle(ev: KeyboardEvent) {
      if (
        !(ev.ctrlKey || ev.metaKey) ||
        ev.shiftKey ||
        ev.altKey ||
        ev.repeat ||
        ev.defaultPrevented
      )
        return;
      if ((ev.target as HTMLElement | null)?.closest('input,textarea,select,[contenteditable]'))
        return;
      const key = ev.key.toLowerCase();
      if (
        !['c', 'v', 'd'].includes(key) ||
        (key === 'v' ? !equipmentClipboard : !equipmentIds.length)
      )
        return;
      ev.preventDefault();
      action(key);
    }
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  });
  const actions = (
    <>
      <p>{t('equipment.multiHint')}</p>
      <div className="equipment-actions">
        <button disabled={!equipmentIds.length} onClick={() => action('c')}>
          {t('equipment.copy')}
        </button>
        <button disabled={!equipmentClipboard} onClick={() => action('v')}>
          {t('equipment.paste')}
          {equipmentClipboard ? ' (' + equipmentClipboard.items.length + ')' : ''}
        </button>
        <button disabled={!equipmentIds.length} onClick={() => action('d')}>
          {t('equipment.duplicate')}
        </button>
      </div>
    </>
  );
  function arrange(axis: 'x' | 'y', mode: EquipmentLayout) {
    const next = arrangeEquipment(project, equipmentIds, axis, mode);
    if (!next) {
      useProjectStore.setState({ commandError: t('equipment.layoutError') });
      return;
    }
    useProjectStore.setState({ commandError: null });
    if (next.length)
      useProjectStore.getState().batch(
        next.map((item) => saveEquipment(item)),
        t('equipment.arrange'),
      );
  }
  if (equipmentIds.length > 1)
    return (
      <section className="furnish">
        <strong data-testid="equipment-count">
          {t('equipment.count', { count: equipmentIds.length })}
        </strong>
        <fieldset className="equipment-layout">
          <legend>{t('equipment.arrange')}</legend>
          {(['x', 'y'] as const).map((axis) => (
            <div key={axis}>
              {(['start', 'center', 'end', 'space'] as const).map((mode) => (
                <button
                  type="button"
                  key={mode}
                  disabled={mode === 'space' && equipmentIds.length < 3}
                  onClick={() => arrange(axis, mode)}
                >
                  {t('equipment.' + axis + '_' + mode)}
                </button>
              ))}
            </div>
          ))}
          {equipmentIds.length < 3 && <small>{t('equipment.spaceHint')}</small>}
        </fieldset>
        {actions}
        <ul>
          {equipmentIds.map((id) => (
            <li key={id}>
              {t('equipment.' + project.equipment[id]!.kind)} · {project.equipment[id]!.widthMm} ×{' '}
              {project.equipment[id]!.heightMm} mm
            </li>
          ))}
        </ul>
        <button
          className="room-trigger"
          onClick={() => useProjectStore.setState({ equipmentIds: [], placingEquipment: false })}
        >
          {t('equipment.catalog')}
        </button>
      </section>
    );
  const selected = selectedEquipment ? project.equipment[selectedEquipment] : undefined;
  if (selected && selected.floorId === floorId)
    return (
      <section className="furnish">
        <button
          className="room-trigger"
          onClick={() => useProjectStore.setState({ equipmentIds: [], placingEquipment: false })}
        >
          ← {t('equipment.catalog')}
        </button>
        {actions}
        <Thumbnail kind={selected.kind} />
        <p>{t('equipment.handles')}</p>
        <Item key={selected.id} e={selected} active />
      </section>
    );
  return (
    <section className="furnish">
      <Thumbnail kind={equipmentKind} />
      <strong>
        {t('equipment.' + equipmentKind)} · {equipmentSizes[equipmentKind].join(' × ')} mm
      </strong>
      <p>{t('equipment.hint')}</p>
      {actions}
      {Object.values(project.equipment)
        .filter((e) => e.floorId === floorId)
        .reverse()
        .map((e) => (
          <Item key={e.id} e={e} />
        ))}
    </section>
  );
}

export function EquipmentCatalog() {
  const { t } = useTranslation();
  const { equipmentKind, setEquipmentKind, placingEquipment } = useProjectStore();
  const [category, setCategory] = useState('all');
  const categories = {
    all: EQUIPMENT_TYPES,
    bathroom: ['bath', 'basin', 'shower'],
    living: ['bed', 'sofa', 'cabinet'],
    dining: ['kitchen', 'table'],
  };
  return (
    <section className="furnish">
      <strong>{t('tool.equipment')}</strong>{' '}
      <nav>
        {Object.keys(categories).map((c) => (
          <button key={c} aria-pressed={category === c} onClick={() => setCategory(c)}>
            {t('equipment.' + c)}
          </button>
        ))}
      </nav>
      <div>
        {EQUIPMENT_TYPES.filter((k) =>
          categories[category as keyof typeof categories].some((v) => v === k),
        ).map((k) => (
          <button
            key={k}
            data-testid={'equip-' + k}
            aria-pressed={placingEquipment && equipmentKind === k}
            onClick={() => setEquipmentKind(k)}
          >
            <Thumbnail kind={k} />
            {t('equipment.' + k)}
            <small>{equipmentSizes[k].join(' × ')} mm</small>
          </button>
        ))}
      </div>
    </section>
  );
}
