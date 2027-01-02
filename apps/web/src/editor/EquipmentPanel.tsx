import { equipmentAction } from './equipmentActions';
import { Thumbnail } from './Furniture';
import {
  EQUIPMENT_TYPES,
  type Device,
  type Equipment,
  type EquipmentType,
  type Id,
  groupEquipment,
  linkEquipment,
} from '@ed/core';
import {
  arrangeEquipment,
  type EquipmentLayout,
  equipmentZone,
  saveEquipment,
  equipmentSizes,
  equipmentIssues,
  equipmentRoomId,
  pointInPolygon,
  resolveDevice,
  roomFloors,
} from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { RemoveButton } from './RemoveButton';
import { useState, useEffect } from 'react';
import { useProjectStore } from '../store';
import { useCatalog } from '../catalog';
import { ModelLibrary } from './ModelLibrary';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';

function Item({ e, active = false }: { e: Equipment; active?: boolean }) {
  const { t } = useTranslation();
  const { dispatch, requestFocus, setTool, project } = useProjectStore();
  const [linked, setLinked] = useState(false);
  const [gap, setGap] = useState(0);
  const name = e.name ?? t('equipment.' + e.kind);
  const room = equipmentRoomId(project, e);
  const models = project.visual?.models ?? [];
  return (
    <details open={active} data-testid="equipment-item">
      <summary {...(active && { 'data-detail': true })}>
        {name} · {e.widthMm} × {e.heightMm} mm
      </summary>
      <p data-testid="equipment-room">
        {room
          ? t('equipment.room', { name: project.rooms[room]!.name || project.rooms[room]!.number })
          : t('equipment.noRoom')}
      </p>
      <TextField
        label={t('equipment.name')}
        testId="equipment-name"
        value={e.name ?? ''}
        onCommit={(v) => dispatch(saveEquipment({ ...e, name: v }))}
      />
      <SelectField
        label={t('equipment.kind')}
        value={e.kind}
        options={EQUIPMENT_TYPES.map((k) => [k, t('equipment.' + k)])}
        onChange={(kind) => dispatch(saveEquipment({ ...e, kind: kind as EquipmentType }))}
      />
      {(['x', 'y', 'widthMm', 'heightMm'] as const).map((k) => (
        <NumberField
          key={k}
          label={t('protect.' + k)}
          value={e[k]}
          onCommit={(v) => dispatch(saveEquipment({ ...e, [k]: v }))}
        />
      ))}
      <OptionalNumberField
        label={t('equipment.elevation')}
        testId="equipment-elevation"
        value={e.elevationMm ?? null}
        onCommit={(v) => dispatch(saveEquipment({ ...e, elevationMm: v }))}
      />
      <OptionalNumberField
        label={t('equipment.base')}
        testId="equipment-base"
        min={0}
        value={e.baseMm ?? null}
        placeholder={t('equipment.onFloor')}
        onCommit={(v) => dispatch(saveEquipment({ ...e, baseMm: v }))}
      />
      {models.length > 0 && (
        <SelectField
          label={t('equipment.model')}
          testId="equipment-model"
          value={e.modelId ?? ''}
          options={[
            ['', t('equipment.noModel')],
            ...models.map((m): [string, string] => [m.id, m.name]),
          ]}
          onChange={(modelId) => {
            const m = models.find((x) => x.id === modelId);
            if (!m) return dispatch(saveEquipment({ ...e, modelId: null }));
            const side = (e.turns ?? 0) % 2;
            dispatch(
              saveEquipment({
                ...{ ...e, modelId, elevationMm: (e.baseMm ?? 0) + m.heightMm },
                widthMm: side ? m.depthMm : m.widthMm,
                heightMm: side ? m.widthMm : m.depthMm,
              }),
            );
          }}
        />
      )}
      <TextField
        label={t('equipment.product')}
        testId="equipment-product"
        value={e.product ?? ''}
        onCommit={(v) => dispatch(saveEquipment({ ...e, product: v }))}
      />
      <p className="hint">{t(e.product ? 'equipment.budgeted' : 'equipment.visualOnly')}</p>
      <Links e={e} roomId={room} />
      <button onClick={() => requestFocus([e, { x: e.x + e.widthMm, y: e.y + e.heightMm }])}>
        {t('protect.show')}
      </button>
      <button onClick={() => equipmentAction('rotate', [e.id])}>{t('equipment.rotate')}</button>
      <button data-testid="equipment-mirror" onClick={() => equipmentAction('mirror', [e.id])}>
        {t('equipment.mirror')}
      </button>
      <RemoveButton of={{ kind: 'equipment', id: e.id }} />
      <NumberField label={t('equipment.gap')} value={gap} min={0} onCommit={setGap} />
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
/** Přípojky v místnosti, které uživatel sám spojí s kusem. Nic se nezakládá. */
function Links({ e, roomId }: { e: Equipment; roomId: Id | null }) {
  const { t } = useTranslation();
  const { dispatch, project: p } = useProjectStore();
  const { byCode } = useCatalog();
  const linked = new Set(e.linkedIds);
  const { zones } = roomFloors(p, e.floorId);
  const roomOf = (d: Device) => {
    const at = resolveDevice(p, d)?.pose;
    return (at && zones.find((z) => pointInPolygon(at, z.polygon))?.id) ?? null;
  };
  const rows = [
    ...Object.values(p.devices).flatMap((d) => {
      const item = byCode.get(d.catalogCode);
      return d.floorId === e.floorId &&
        (linked.has(d.id) || (roomOf(d) === roomId && item?.category !== 'luminaire'))
        ? [{ id: d.id, name: d.label || item?.name || d.catalogCode }]
        : [];
    }),
    ...Object.values(p.units).flatMap((u) =>
      u.floorId === e.floorId ? [{ id: u.id, name: u.name }] : [],
    ),
  ];
  if (!rows.length) return null;
  return (
    <details data-testid="equipment-links">
      <summary>{t('equipment.links', { n: linked.size })}</summary>
      <p>{t('equipment.linksHint')}</p>
      {rows.map((r) => (
        <label key={r.id}>
          <input
            type="checkbox"
            checked={linked.has(r.id)}
            onChange={(ev) =>
              dispatch(
                linkEquipment({
                  id: e.id,
                  linkedIds: ev.target.checked
                    ? [...linked, r.id]
                    : [...linked].filter((x) => x !== r.id),
                }),
              )
            }
          />{' '}
          {r.name}
        </label>
      ))}
    </details>
  );
}
/** Průniky, křídla dveří, servisní zóny a zakryté zásuvky na podlaží. */
function Issues() {
  const { t } = useTranslation();
  const { project: p, floorId, requestFocus } = useProjectStore();
  const { byCode } = useCatalog();
  const rows = equipmentIssues(p, floorId, (d) => byCode.get(d.catalogCode)?.category === 'socket');
  const label = (id: Id) => {
    const e = p.equipment[id];
    return e ? (e.name ?? t('equipment.' + e.kind)) : '';
  };
  if (!Object.values(p.equipment).some((e) => e.floorId === floorId)) return null;
  return (
    <section data-testid="equipment-issues" aria-live="polite">
      <strong>
        {rows.length ? t('equipment.issues', { count: rows.length }) : t('equipment.noIssues')}
      </strong>
      <ul>
        {rows.map((i) => {
          const e = p.equipment[i.equipmentId]!;
          return (
            <li key={i.kind + i.equipmentId + i.otherId}>
              <button
                onClick={() => {
                  useProjectStore.setState({ equipmentIds: [e.id], placingEquipment: false });
                  requestFocus([e, { x: e.x + e.widthMm, y: e.y + e.heightMm }]);
                }}
              >
                {t('equipment.issue.' + i.kind, {
                  name: label(e.id),
                  other:
                    i.kind === 'overlap'
                      ? label(i.otherId)
                      : (p.protectionZones[i.otherId]?.name ??
                        p.openings[i.otherId]?.code ??
                        p.devices[i.otherId]?.label ??
                        ''),
                })}
              </button>{' '}
              <small>
                {t('equipment.shape.' + i.shape)}
                {i.heightUnknown && ` · ${t('equipment.heightUnknown')}`}
              </small>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
export function EquipmentPanel() {
  const { t } = useTranslation();
  const { project, floorId, equipmentKind, equipmentIds, equipmentClipboard, dispatch } =
    useProjectStore();
  const selectedEquipment = equipmentIds[0];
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
      equipmentAction(key);
    }
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  });
  const actions = (
    <>
      <p>{t('equipment.multiHint')}</p>
      <div className="equipment-actions">
        <button disabled={!equipmentIds.length} onClick={() => equipmentAction('c')}>
          {t('equipment.copy')}
        </button>
        <button disabled={!equipmentClipboard} onClick={() => equipmentAction('v')}>
          {t('equipment.paste')}
          {equipmentClipboard ? ' (' + equipmentClipboard.items.length + ')' : ''}
        </button>
        <button disabled={!equipmentIds.length} onClick={() => equipmentAction('d')}>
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
        <div className="equipment-actions">
          <button onClick={() => equipmentAction('rotate')}>{t('equipment.rotate')}</button>
          <button onClick={() => equipmentAction('mirror')}>{t('equipment.mirror')}</button>
          {equipmentIds.every((id) => project.equipment[id]!.groupId) ? (
            <button
              data-testid="equipment-ungroup"
              onClick={() => dispatch(groupEquipment({ ids: equipmentIds, group: false }))}
            >
              {t('equipment.ungroup')}
            </button>
          ) : (
            <button
              data-testid="equipment-group"
              onClick={() => dispatch(groupEquipment({ ids: equipmentIds, group: true }))}
            >
              {t('equipment.group')}
            </button>
          )}
        </div>
        <Issues />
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
        <Issues />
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
      <Issues />
      <ModelLibrary />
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
    bathroom: ['bath', 'basin', 'shower', 'toilet'],
    living: ['bed', 'sofa', 'cabinet', 'desk', 'chair'],
    dining: ['kitchen', 'wallCabinet', 'table', 'chair'],
    appliances: ['fridge', 'cooker', 'dishwasher', 'washer'],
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
