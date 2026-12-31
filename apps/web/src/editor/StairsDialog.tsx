import {
  type Id,
  STAIR_SHAPES,
  type Stair,
  type StairShape,
  removeStair,
  saveStair,
} from '@ed/core';
import { stairLines } from '@ed/electrical';
import {
  floorRiseMm,
  resolveFloorRooms,
  stairIntoRoom,
  stairTakeoff,
  stairTurned,
} from '@ed/geometry';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bomRow } from '../bomView';
import { runFunction } from '../functions';
import { useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { Window, WindowHead } from '../ui/window';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import './services.css';
import './foundation.css';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
/** Rozdělí výšky mezi ramena co nejrovnoměrněji, první dostane víc. */
const split = (risers: number, flights: number) =>
  Array.from({ length: flights }, (_, i) => Math.floor((risers + flights - 1 - i) / flights));

/** Schodiště: tvar, rozměry, poloha a výkaz. */
export function StairsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const lines = useMemo(() => stairLines(p), [p]);
  const stairs = p.stairs ?? [];
  return (
    <Window className="services foundation" label={t('stairs.title')} kind="live" onClose={onClose}>
      <WindowHead>
        <Action
          small
          reason={stairs.length ? undefined : t('stairs.nothing')}
          onClick={() => {
            onClose();
            useNavStore.setState({ model3: { floorId: stairs[0]!.floorId, focus: null } });
          }}
        >
          {t('foundation.show3d')}
        </Action>
      </WindowHead>
      <p className="hint">{t('stairs.hint')}</p>
      {stairs.map((s) => (
        <StairForm key={s.id} stair={s} />
      ))}
      <h4>{t('stairs.add')}</h4>
      <NewStair key={stairs.length} onDone={onClose} />
      {lines.length > 0 && (
        <>
          <h4>{t('stairs.materials')}</h4>
          <table className="ui-table" data-testid="stair-materials">
            <thead>
              <tr>
                <th>{t('budget.item')}</th>
                <th>{t('finish.qty')}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const { name, unit } = bomRow(p, l, t);
                return (
                  <tr key={l.key}>
                    <td>{name}</td>
                    <td>
                      {fmt(l.qty)} {unit}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Action
            onClick={() => {
              onClose();
              runFunction('budget.summary');
            }}
          >
            {t('finish.budget')}
          </Action>
        </>
      )}
      <p className="hint">{t('stairs.note')}</p>
    </Window>
  );
}

function NewStair({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch, setFloor, floorId: current } = useProjectStore();
  const floors = p.floorOrder.flatMap((id) => p.floors[id] ?? []);
  const [d, set] = useState({
    name: '',
    floorId: (current ?? floors[0]?.id) as Id | undefined,
    roomId: '',
    shape: 'straight' as StairShape,
    risers: '',
    widthMm: '',
    treadMm: '',
  });
  const rooms = useMemo(
    () =>
      d.floorId ? resolveFloorRooms(p, d.floorId).rooms.filter((r) => r.polygon !== null) : [],
    [p, d.floorId],
  );
  const [risers, widthMm, treadMm] = [d.risers, d.widthMm, d.treadMm].map((v) =>
    toNumber(v || 'x'),
  ) as [number, number, number];
  const least = d.shape === 'straight' ? 2 : 4;
  const ready =
    !!d.floorId &&
    !!d.name.trim() &&
    Number.isInteger(risers) &&
    risers >= least &&
    risers <= 40 &&
    widthMm > 0 &&
    treadMm > 0;
  if (!floors.length) return null;
  const rise = d.floorId ? floorRiseMm(p, d.floorId) : null;
  return (
    <form
      className="heat-fields"
      data-testid="stair-new"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        const stair = {
          name: d.name.trim(),
          floorId: d.floorId!,
          x: 0,
          y: 0,
          shape: d.shape,
          flights: split(risers, d.shape === 'straight' ? 1 : 2),
          widthMm,
          treadMm,
        };
        const room = (rooms.find((r) => r.id === d.roomId) ?? rooms[0])?.polygon;
        const draft: Stair = {
          id: d.floorId!,
          rotationDeg: 0,
          turn: 'right',
          landingMm: null,
          gapMm: 0,
          riseMm: null,
          slab: null,
          tread: '',
          riser: '',
          railing: '',
          railingSides: 1,
          ...stair,
        };
        dispatch(saveStair({ ...stair, ...(room && stairIntoRoom(p, draft, room)) }));
        setFloor(d.floorId!);
        onDone();
      }}
    >
      <label>
        {t('foundation.field.name')}
        <input
          value={d.name}
          placeholder={t('stairs.namePlaceholder')}
          data-testid="stair-new-name"
          onChange={(e) => set({ ...d, name: e.target.value })}
        />
      </label>
      <SelectField
        label={t('stairs.field.floor')}
        value={d.floorId ?? ''}
        options={floors.map((f) => [f.id, f.name])}
        testId="stair-new-floor"
        onChange={(v) => set({ ...d, floorId: v as Id, roomId: '' })}
      />
      {rooms.length > 0 && (
        <SelectField
          label={t('stairs.field.room')}
          value={d.roomId || rooms[0]!.id}
          options={rooms.map((r) => {
            const room = p.rooms[r.id]!;
            return [
              r.id,
              [room.number, room.name || t(`roomType.${room.type}`)].filter(Boolean).join(' · '),
            ];
          })}
          testId="stair-new-room"
          onChange={(roomId) => set({ ...d, roomId })}
        />
      )}
      <SelectField
        label={t('roof.field.kind')}
        value={d.shape}
        options={STAIR_SHAPES.map((k) => [k, t(`stairs.shape.${k}`)])}
        testId="stair-new-shape"
        onChange={(v) => set({ ...d, shape: v as StairShape })}
      />
      {(['risers', 'widthMm', 'treadMm'] as const).map((k) => (
        <label key={k}>
          {t(`stairs.field.${k}`)}
          <input
            inputMode="decimal"
            value={d[k]}
            data-testid={`stair-new-${k}`}
            onChange={(e) => set({ ...d, [k]: e.target.value })}
          />
        </label>
      ))}
      <button disabled={!ready} data-testid="stair-add">
        {t('stairs.place')}
      </button>
      {rise !== null && risers >= least && (
        <p data-testid="stair-new-riser">
          {t('stairs.riserPreview', { rise: fmt(rise), h: fmt(rise / risers, 1) })}
        </p>
      )}
    </form>
  );
}

function StairForm({ stair: s }: { stair: Stair }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const x = stairTakeoff(p, s);
  const save = (c: Partial<Omit<Stair, 'id'>>) => dispatch(saveStair({ id: s.id, ...c }));
  const rise = floorRiseMm(p, s.floorId);
  return (
    <fieldset data-testid="stair-part">
      <legend>
        {s.name} · {p.floors[s.floorId]?.name}
      </legend>
      <div className="heat-fields">
        <TextField
          label={t('foundation.field.name')}
          value={s.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        <SelectField
          label={t('roof.field.kind')}
          value={s.shape}
          options={STAIR_SHAPES.map((k) => [k, t(`stairs.shape.${k}`)])}
          testId="stair-shape"
          onChange={(v) =>
            save({
              shape: v as StairShape,
              flights: split(
                Math.max(x.risers, v === 'straight' ? 2 : 4),
                v === 'straight' ? 1 : 2,
              ),
            })
          }
        />
        {s.shape !== 'straight' && (
          <SelectField
            label={t('stairs.field.turn')}
            value={s.turn}
            options={(['right', 'left'] as const).map((k) => [k, t(`stairs.turn.${k}`)])}
            testId="stair-turn"
            onChange={(v) => save({ turn: v as Stair['turn'] })}
          />
        )}
        {s.flights.map((n, i) => (
          <NumberField
            key={i}
            label={
              s.flights.length > 1
                ? t('stairs.field.flight', { n: i + 1 })
                : t('stairs.field.risers')
            }
            integer
            min={2}
            max={40}
            value={n}
            testId={`stair-flight-${i}`}
            onCommit={(v) => save({ flights: s.flights.map((f, k) => (k === i ? v : f)) })}
          />
        ))}
        {s.shape !== 'half' && (
          <SelectField
            label={t('stairs.field.flights')}
            value={String(s.flights.length)}
            options={(s.shape === 'quarter' ? [2, 3] : [1, 2, 3]).map((n) => [
              String(n),
              String(n),
            ])}
            testId="stair-flights"
            onChange={(v) => save({ flights: split(Math.max(x.risers, 2 * Number(v)), Number(v)) })}
          />
        )}
        {(['widthMm', 'treadMm'] as const).map((k) => (
          <NumberField
            key={k}
            label={t(`stairs.field.${k}`)}
            min={1}
            value={s[k]}
            testId={`stair-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        {s.shape !== 'quarter' && s.flights.length > 1 && (
          <OptionalNumberField
            label={t('stairs.field.landingMm')}
            min={1}
            value={s.landingMm}
            placeholder={fmt(s.widthMm)}
            testId="stair-landing"
            onCommit={(landingMm) => save({ landingMm })}
          />
        )}
        {s.shape === 'half' && (
          <NumberField
            label={t('stairs.field.gapMm')}
            min={0}
            value={s.gapMm}
            testId="stair-gap"
            onCommit={(gapMm) => save({ gapMm })}
          />
        )}
        <OptionalNumberField
          label={t('stairs.field.riseMm')}
          min={1}
          value={s.riseMm}
          placeholder={rise === null ? t('foundation.unset') : fmt(rise)}
          testId="stair-rise"
          onCommit={(riseMm) => save({ riseMm })}
        />
        <NumberField
          label={t('stairs.field.rotationDeg')}
          min={0}
          max={359}
          value={s.rotationDeg}
          testId="stair-rotation"
          onCommit={(rotationDeg) => save({ rotationDeg })}
        />
        <Action small onClick={() => save(stairTurned(p, s))} data-testid="stair-rotate">
          {t('stairs.rotate')}
        </Action>
      </div>
      <p data-testid="stair-result">
        {[
          x.riserMm === null
            ? t('stairs.noRise')
            : t('stairs.result.riser', { n: x.risers, v: fmt(x.riserMm, 1) }),
          x.ruleMm !== null && t('stairs.result.rule', { v: fmt(x.ruleMm, 0) }),
          x.slopeDeg !== null && t('stairs.result.slope', { v: fmt(x.slopeDeg, 1) }),
          t('stairs.result.tread', { v: fmt(x.treadM2) }),
          x.riserM2 !== null && t('stairs.result.risers', { v: fmt(x.riserM2) }),
          x.railingM !== null && t('stairs.result.railing', { v: fmt(x.railingM) }),
          x.concreteM3 !== null && t('stairs.result.concrete', { v: fmt(x.concreteM3) }),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <div className="heat-fields">
        <OptionalNumberField
          label={t('stairs.field.slab')}
          min={1}
          value={s.slab?.thicknessMm ?? null}
          placeholder={t('stairs.noSlab')}
          testId="stair-slab"
          onCommit={(v) => save({ slab: v ? { concrete: '', ...s.slab, thicknessMm: v } : null })}
        />
        {s.slab && (
          <TextField
            label={t('foundation.field.concrete')}
            value={s.slab.concrete}
            testId="stair-concrete"
            onCommit={(v) => save({ slab: { ...s.slab!, concrete: v.trim() } })}
          />
        )}
        {(['tread', 'riser', 'railing'] as const).map((k) => (
          <TextField
            key={k}
            label={t(`stairs.part.${k}`)}
            value={s[k]}
            placeholder={t(`stairs.placeholder.${k}`)}
            testId={`stair-item-${k}`}
            onCommit={(v) => save({ [k]: v.trim() })}
          />
        ))}
        {s.railing && (
          <SelectField
            label={t('stairs.field.railingSides')}
            value={String(s.railingSides)}
            options={[
              ['1', t('stairs.sides.one')],
              ['2', t('stairs.sides.two')],
            ]}
            onChange={(v) => save({ railingSides: Number(v) })}
          />
        )}
      </div>
      <Action kind="danger" small onClick={() => dispatch(removeStair({ id: s.id }))}>
        {t('stairs.remove')}
      </Action>
    </fieldset>
  );
}
