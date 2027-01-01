import type { Id, Point, Project } from '@ed/core';
import {
  type CircuitCopyMode,
  type RoomCopyPlan,
  type RoomTurn,
  planRoomCopy,
} from '@ed/electrical';
import { bbox, resolveFloorRooms } from '@ed/geometry';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore, userCtx } from '../store';
import { Window } from '../ui/window';
import { roomName } from './SelectionCard';

const coords = (points: readonly Point[]) => points.map((p) => p.x + ',' + p.y).join(' ');
const MODES: readonly CircuitCopyMode[] = ['new', 'same', 'none'];
const SKIPPED = ['noWall', 'opening', 'noOpening', 'outside', 'exists'] as const;

/** Místnosti s uzavřeným obrysem po podlažích, kam jde kopírovat. */
function targetsOf(p: Project, sourceId: Id) {
  return p.floorOrder.flatMap((floorId) => {
    const ids = resolveFloorRooms(p, floorId)
      .rooms.filter((r) => r.polygon && r.id !== sourceId)
      .map((r) => r.id);
    return ids.length ? [{ floorId, name: p.floors[floorId]!.name, ids }] : [];
  });
}

export function RoomCopy({ id }: { id: Id }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="room-trigger"
        data-testid="room-copy"
        onClick={() => setOpen(true)}
      >
        {t('roomCopy.open')}
      </button>
      {open && <RoomCopyDialog id={id} onClose={() => setOpen(false)} />}
    </>
  );
}

function RoomCopyDialog({ id, onClose }: { id: Id; onClose: () => void }) {
  const { t } = useTranslation();
  const { project: p, batch } = useProjectStore();
  const { byCode } = useCatalog();
  const source = p.rooms[id]!;
  const [targetId, setTargetId] = useState<Id | ''>('');
  const [turn, setTurn] = useState<RoomTurn | undefined>();
  const [modes, setModes] = useState<Record<string, CircuitCopyMode>>({});
  const targets = useMemo(() => targetsOf(p, id), [p, id]);

  const { plan, error } = useMemo((): { plan: RoomCopyPlan | null; error: string | null } => {
    if (!targetId) return { plan: null, error: null };
    try {
      const made = planRoomCopy(
        p,
        {
          sourceId: id,
          targetId,
          turn,
          circuits: modes,
          itemOf: (code) => byCode.get(code) ?? null,
        },
        userCtx,
      );
      return { plan: made, error: made ? null : t('roomCopy.noOutline') };
    } catch (e) {
      return { plan: null, error: e instanceof Error ? e.message : String(e) };
    }
  }, [p, id, targetId, turn, modes, byCode, t]);

  const placed = plan?.ids.size ?? 0;
  const count = (state: string) =>
    plan?.items.reduce((n, i) => n + (i.state === state ? i.deviceIds.length : 0), 0) ?? 0;
  const notes = plan
    ? [
        ...(count('moved') ? [t('roomCopy.note.moved', { count: count('moved') })] : []),
        ...SKIPPED.flatMap((s) => (count(s) ? [t(`roomCopy.note.${s}`, { count: count(s) })] : [])),
        ...(plan.existing.length
          ? [t('roomCopy.note.present', { count: plan.existing.length })]
          : []),
        ...(plan.resized ? [t('roomCopy.note.resized')] : []),
        ...(plan.boards ? [t('roomCopy.note.boards', { count: plan.boards })] : []),
        ...(plan.outsideLinks ? [t('roomCopy.note.links', { count: plan.outsideLinks })] : []),
      ]
    : [];
  const rotate = (step: (v: number) => number) => setTurn(step(plan!.turn) as RoomTurn);
  const apply = () => {
    batch(plan!.commands, t('roomCopy.undo', { name: roomName(t, p, source) }));
    return useProjectStore.getState().commandError;
  };

  return (
    <Window
      className="modal import-dialog dxf-devices"
      data-testid="room-copy-dialog"
      label={t('roomCopy.title', { name: roomName(t, p, source) })}
      onClose={onClose}
      kind="draft"
      closeLabel={t('window.cancel')}
      save={{
        label: placed ? t('roomCopy.confirm', { count: placed }) : t('roomCopy.confirmNone'),
        testId: 'room-copy-confirm',
        run: apply,
        reason: !targetId
          ? t('roomCopy.needTarget')
          : (error ?? (placed ? undefined : t('roomCopy.nothing'))),
      }}
    >
      <p className="hint">{t('roomCopy.intro')}</p>
      <label>
        {t('roomCopy.target')}{' '}
        <select
          data-testid="room-copy-target"
          value={targetId}
          onChange={(e) => {
            setTargetId(e.target.value as Id | '');
            setTurn(undefined);
          }}
        >
          <option value="">{t(targets.length ? 'roomCopy.choose' : 'roomCopy.noTargets')}</option>
          {targets.map((f) => (
            <optgroup key={f.floorId} label={f.name}>
              {f.ids.map((r) => (
                <option key={r} value={r}>
                  {roomName(t, p, p.rooms[r]!)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {plan && (
        <>
          <CopyPreview plan={plan} label={t('roomCopy.preview')} />
          <div className="import-zoom">
            <button
              type="button"
              data-testid="room-copy-rotate"
              onClick={() => rotate((v) => (v >= 4 ? 4 : 0) + ((v + 1) % 4))}
            >
              {t('roomCopy.rotate')}
            </button>
            <button
              type="button"
              data-testid="room-copy-mirror"
              aria-pressed={plan.turn >= 4}
              onClick={() => rotate((v) => (v + 4) % 8)}
            >
              {t('roomCopy.mirror')}
            </button>
            <span className="meta">{t('roomCopy.legend')}</span>
          </div>
          {plan.circuits.length > 0 && (
            <table className="dxf-devices-table" data-testid="room-copy-circuits">
              <thead>
                <tr>
                  <th>{t('roomCopy.circuit')}</th>
                  <th className="num">{t('roomCopy.devices')}</th>
                  <th>{t('roomCopy.connect')}</th>
                </tr>
              </thead>
              <tbody>
                {plan.circuits.map((c) => (
                  <tr key={c.key}>
                    <td>
                      <strong>{c.label}</strong>
                      {c.shared && <span className="meta"> {t('roomCopy.shared')}</span>}
                    </td>
                    <td className="num">{c.devices}</td>
                    <td>
                      <select
                        aria-label={t('roomCopy.connectFor', { name: c.label })}
                        value={c.mode}
                        onChange={(e) =>
                          setModes({ ...modes, [c.key]: e.target.value as CircuitCopyMode })
                        }
                      >
                        {MODES.map((m) => (
                          <option key={m} value={m}>
                            {t(`roomCopy.mode.${m}`)}
                          </option>
                        ))}
                      </select>
                      {c.full && <span className="import-warnings"> {t('roomCopy.full')}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {notes.length > 0 && (
            <ul className="import-warnings" data-testid="room-copy-notes">
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <p className="hint">{t('roomCopy.left')}</p>
        </>
      )}
    </Window>
  );
}

const COLORS = { place: '#075a9c', moved: '#b45309' } as Record<string, string>;

function CopyPreview({ plan, label }: { plan: RoomCopyPlan; label: string }) {
  const b = bbox(plan.polygon);
  const unit = Math.max(b.maxX - b.minX, b.maxY - b.minY) / 40;
  return (
    <svg
      role="img"
      className="room-copy-preview"
      aria-label={label}
      viewBox={[
        b.minX - 2 * unit,
        b.minY - 2 * unit,
        b.maxX - b.minX + 4 * unit,
        b.maxY - b.minY + 4 * unit,
      ].join(' ')}
    >
      <polygon
        points={coords(plan.polygon)}
        fill="#fff"
        stroke="#637284"
        strokeWidth={unit * 0.4}
      />
      {plan.openings.map((o, i) => (
        <line
          key={i}
          x1={o.a.x}
          y1={o.a.y}
          x2={o.b.x}
          y2={o.b.y}
          stroke={o.class === 'window' ? '#38bdf8' : '#d6a46a'}
          strokeWidth={unit * 0.9}
        />
      ))}
      {plan.existing.map((q, i) => (
        <circle key={i} cx={q.x} cy={q.y} r={unit * 0.6} fill="#94a3b8" />
      ))}
      {plan.items.map((item, i) =>
        COLORS[item.state] ? (
          <circle
            key={i}
            cx={item.at.x}
            cy={item.at.y}
            r={unit * (item.deviceIds.length > 1 ? 1.1 : 0.8)}
            fill={COLORS[item.state]}
          />
        ) : item.state === 'exists' ? null : (
          <path
            key={i}
            d={`M${item.at.x - unit},${item.at.y - unit}l${2 * unit},${2 * unit}m0,${-2 * unit}l${-2 * unit},${2 * unit}`}
            stroke="#be123c"
            strokeWidth={unit * 0.4}
          />
        ),
      )}
    </svg>
  );
}
