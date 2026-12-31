import type { HeatSettings, Id, RoomHeat } from '@ed/core';
import { floorHeating, heatLoss, proposeFloorHeating, setHeat, setRoomHeat } from '@ed/services';
import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { HeatSourcePanel } from './HeatSourcePanel';
import { RadiatorPanel } from './RadiatorPanel';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { AssemblyEditor, MaterialTable, assemblyFor, usedMaterials } from './HeatAssembly';
import { compact, fmt } from './heatText';
import './services.css';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { Window } from '../ui/window';

/** Tepelné ztráty po místnostech, podlahové vytápění, radiátory a zdroj tepla. */
export function HeatDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const store = useProjectStore();
  const { project: p, dispatch, batch } = store;
  const [tab, setTab] = useState<'loss' | 'radiators' | 'source'>('loss');
  const [open, setOpen] = useState<Id | null>(null);
  const [layersOf, setLayersOf] = useState<string | null>(null);
  const { loss, floor, proposal } = useMemo(() => {
    const loss = heatLoss(p);
    return { loss, floor: floorHeating(p, loss.rooms), proposal: proposeFloorHeating(p) };
  }, [p]);
  const heat = p.heat ?? {};
  const f = heat.floor ?? {};
  const save = (c: { [K in keyof HeatSettings]?: HeatSettings[K] | null }) =>
    dispatch(setHeat({ heat: compact<HeatSettings>({ ...heat, ...c }) }));
  const saveFloor = (c: {
    [K in keyof NonNullable<HeatSettings['floor']>]?: NonNullable<HeatSettings['floor']>[K] | null;
  }) => save({ floor: compact<NonNullable<HeatSettings['floor']>>({ ...f, ...c }) });
  const saveRoom = (id: Id, c: { [K in keyof RoomHeat]?: RoomHeat[K] | null }) =>
    dispatch(setRoomHeat({ id, heat: compact<RoomHeat>({ ...p.rooms[id]!.heat, ...c }) }));
  const roomName = (id: Id) => {
    const r = p.rooms[id]!;
    return `${r.number} ${r.name}`.trim() || t('heat.room');
  };
  const surfaceName = (key: string) => {
    const [kind, a, b] = key.split(':');
    if (kind === 'wall') return `${t(`wallType.${a}`)} ${b} mm`;
    if (kind === 'opening') return t(`openingKind.${a}`);
    return t(`heat.${kind}Of`, { floor: p.floors[a as Id]?.name ?? '?' });
  };
  const keys = [
    ...new Set([
      ...loss.rooms.flatMap((r) => r.surfaces.map((s) => s.key)),
      ...Object.keys(heat.surfaces ?? {}),
      ...Object.keys(heat.assemblies ?? {}),
    ]),
  ].sort();
  const setSurface = (
    key: string,
    c: { u?: number | null; otherC?: number | null; source?: string },
  ) => {
    const old = heat.surfaces?.[key];
    const next = compact<{ u: number; otherC?: number; source: string }>({
      source: '',
      ...old,
      ...c,
    } as never);
    const rest = { ...heat.surfaces };
    delete rest[key];
    save({ surfaces: next.u === undefined ? rest : { ...rest, [key]: next } });
  };
  /** Nová hodnota jednoho klíče; null klíč odebere a prázdná mapa se neukládá. */
  const put = <T,>(map: Record<string, T> | undefined, key: string, v: T | null) => {
    const rest = { ...map };
    delete rest[key];
    const next = v === null ? rest : { ...rest, [key]: v };
    return Object.keys(next).length ? next : null;
  };
  const materials = usedMaterials(p, keys);
  const setOther = (key: string, otherC: number | null) => {
    const s = heat.surfaces?.[key];
    const a = heat.assemblies?.[key];
    save({
      ...(s ? { surfaces: { ...heat.surfaces, [key]: compact<typeof s>({ ...s, otherC }) } } : {}),
      ...(a
        ? { assemblies: { ...heat.assemblies, [key]: compact<typeof a>({ ...a, otherC }) } }
        : {}),
    });
  };
  const showUnit = (id: Id) => {
    const u = p.units[id]!;
    store.setMainView('plan');
    store.setFloor(u.floorId);
    store.setTool('select');
    store.select({ kind: 'unit', id });
    store.requestFocus([{ x: u.x, y: u.y }]);
    onClose();
  };
  const manifolds = Object.values(p.units).filter((u) => u.kind === 'manifold');
  const unitName = (id: Id) => p.units[id]?.name || t('services.kind.manifold');
  const total = loss.rooms.reduce<number | null>(
    (s, r) => (s === null || r.totalW === null ? null : s + r.totalW),
    0,
  );
  return (
    <Window className="services" label={t('heat.title')} kind="live" onClose={onClose}>
      <div className="energy-buttons">
        {(['loss', 'radiators', 'source'] as const).map((x) => (
          <button
            key={x}
            aria-pressed={tab === x}
            className={tab === x ? 'active' : ''}
            data-testid={`heat-tab-${x}`}
            onClick={() => setTab(x)}
          >
            {t(`heat.tab.${x}`)}
          </button>
        ))}
      </div>
      {tab === 'radiators' && (
        <RadiatorPanel losses={loss.rooms} roomName={roomName} onUnit={showUnit} />
      )}
      {tab === 'source' && <HeatSourcePanel losses={loss.rooms} />}
      {tab === 'loss' && (
        <>
          <h4>{t('heat.inputs')}</h4>
          <div className="heat-fields">
            <OptionalNumberField
              label={t('heat.outdoor')}
              value={heat.outdoorC ?? null}
              testId="heat-outdoor"
              onCommit={(outdoorC) => save({ outdoorC })}
            />
            <OptionalNumberField
              label={t('heat.bridge')}
              value={heat.bridgeU ?? null}
              testId="heat-bridge"
              onCommit={(bridgeU) => save({ bridgeU })}
            />
            <OptionalNumberField
              label={t('heat.recovery')}
              value={heat.recoveryPct ?? null}
              testId="heat-recovery"
              onCommit={(recoveryPct) => save({ recoveryPct })}
            />
          </div>
          <h4>{t('heat.surfaces')}</h4>
          <table className="ui-table" data-testid="heat-surfaces">
            <thead>
              <tr>
                <th>{t('heat.surface')}</th>
                <th>{t('heat.u')}</th>
                <th>{t('heat.byLayers')}</th>
                <th>{t('heat.other')}</th>
                <th>{t('heat.source')}</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => {
                const s = heat.surfaces?.[key];
                const a = heat.assemblies?.[key];
                const calc = key.startsWith('opening:') ? null : assemblyFor(p, key);
                return (
                  <Fragment key={key}>
                    <tr>
                      <td>{surfaceName(key)}</td>
                      <td>
                        <OptionalNumberField
                          label=""
                          ariaLabel={`${t('heat.u')} ${surfaceName(key)}`}
                          value={s?.u ?? null}
                          testId={`heat-u-${key}`}
                          placeholder={calc?.result.u ? fmt(calc.result.u, 3) : undefined}
                          onCommit={(u) => setSurface(key, { u })}
                        />
                      </td>
                      <td>
                        {calc && (
                          <button
                            className="linklike"
                            aria-expanded={layersOf === key}
                            data-testid={`heat-layers-${key}`}
                            onClick={() => setLayersOf(layersOf === key ? null : key)}
                          >
                            {calc.result.u !== null
                              ? fmt(calc.result.u, 3)
                              : t(
                                  calc.assembly.layers.length
                                    ? 'heat.layersOpen'
                                    : 'heat.layersAdd',
                                )}
                          </button>
                        )}
                      </td>
                      <td>
                        {/^(floor|ceiling):/.test(key) && (s || a) && (
                          <OptionalNumberField
                            label=""
                            ariaLabel={`${t('heat.other')} ${surfaceName(key)}`}
                            value={(s ?? a)!.otherC ?? null}
                            onCommit={(otherC) => setOther(key, otherC)}
                          />
                        )}
                      </td>
                      <td>
                        {s && (
                          <TextField
                            label=""
                            ariaLabel={`${t('heat.source')} ${surfaceName(key)}`}
                            value={s.source}
                            onCommit={(source) => setSurface(key, { source })}
                          />
                        )}
                      </td>
                    </tr>
                    {calc && layersOf === key && (
                      <tr>
                        <td colSpan={5}>
                          {s && <p className="hint">{t('heat.manualWins')}</p>}
                          <AssemblyEditor
                            project={p}
                            id={key}
                            name={surfaceName(key)}
                            materials={materials}
                            others={keys
                              .filter(
                                (k) =>
                                  k !== key &&
                                  !k.startsWith('opening:') &&
                                  assemblyFor(p, k).assembly.layers.length > 0,
                              )
                              .map((k) => [k, surfaceName(k)])}
                            onChange={(v) => save({ assemblies: put(heat.assemblies, key, v) })}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <p className="hint">{t('heat.inputHint')}</p>
          <MaterialTable
            names={materials}
            materials={heat.materials ?? {}}
            onChange={(name, m) => save({ materials: put(heat.materials, name, m) })}
          />

          <h4>{t('heat.rooms')}</h4>
          {loss.issues.length > 0 && (
            <ul data-testid="heat-issues">
              {loss.issues.map((x, i) => (
                <li key={i}>
                  {t(`heat.issue.${x.code}`)}
                  {x.roomId && ` · ${roomName(x.roomId)}`}
                  {x.key && ` · ${surfaceName(x.key)}`}
                  {x.materials && ` · ${x.materials.map((m) => m || t('heat.unnamed')).join(', ')}`}
                  {x.lengthMm !== undefined && ` · ${fmt(x.lengthMm / 1000, 2)} m`}
                </li>
              ))}
            </ul>
          )}
          <table className="ui-table" data-testid="heat-rooms">
            <thead>
              <tr>
                <th>{t('heat.room')}</th>
                <th>{t('heat.temp')}</th>
                <th>{t('heat.air')}</th>
                <th>{t('heat.transmission')}</th>
                <th>{t('heat.ventilation')}</th>
                <th>{t('heat.total')}</th>
                <th>W/m²</th>
              </tr>
            </thead>
            {loss.rooms.map((r) => {
              const name = roomName(r.roomId);
              const own = p.rooms[r.roomId]!.heat;
              return (
                <tbody key={r.roomId}>
                  <tr>
                    <td>
                      <button
                        className="linklike"
                        aria-expanded={open === r.roomId}
                        onClick={() => setOpen(open === r.roomId ? null : r.roomId)}
                      >
                        {name}
                      </button>
                    </td>
                    <td>
                      <OptionalNumberField
                        label=""
                        ariaLabel={`${t('heat.temp')} ${name}`}
                        value={own?.tempC ?? null}
                        onCommit={(tempC) => saveRoom(r.roomId, { tempC })}
                      />
                    </td>
                    <td>
                      <OptionalNumberField
                        label=""
                        ariaLabel={`${t('heat.air')} ${name}`}
                        value={own?.airM3h ?? null}
                        onCommit={(airM3h) => saveRoom(r.roomId, { airM3h })}
                      />
                    </td>
                    <td>{fmt(r.transmissionW)}</td>
                    <td>{fmt(r.ventilationW)}</td>
                    <td data-testid="heat-room-total">{fmt(r.totalW)}</td>
                    <td>{fmt(r.totalW === null ? null : r.totalW / r.areaM2)}</td>
                  </tr>
                  {open === r.roomId &&
                    r.surfaces.map((s) => (
                      <tr key={`${s.key}${s.toRoomId ?? ''}${s.u}`} className="heat-detail">
                        <td>
                          {surfaceName(s.key)}
                          {s.toRoomId && ` → ${roomName(s.toRoomId)}`}
                        </td>
                        <td colSpan={2}>{fmt(s.areaM2, 2)} m²</td>
                        <td colSpan={2}>
                          {fmt(s.u, 3)} W/m²K{s.fromLayers && ` · ${t('heat.byLayers')}`}
                        </td>
                        <td colSpan={2}>{fmt(s.watts)} W</td>
                      </tr>
                    ))}
                </tbody>
              );
            })}
            <tfoot>
              <tr>
                <td colSpan={5}>{t('heat.sum')}</td>
                <td data-testid="heat-total">{fmt(total)}</td>
                <td />
              </tr>
            </tfoot>
          </table>

          <h4>{t('heat.floorHeating')}</h4>
          <div className="heat-fields">
            {(['supplyC', 'returnC', 'outerMm', 'boreMm', 'maxLoopM'] as const).map((key) => (
              <OptionalNumberField
                key={key}
                label={t(`heat.${key}`)}
                value={f[key] ?? null}
                testId={`heat-${key}`}
                onCommit={(v) => saveFloor({ [key]: v })}
              />
            ))}
            <TextField
              label={t('heat.outputSource')}
              value={f.source ?? ''}
              onCommit={(source) => saveFloor({ source: source || null })}
            />
          </div>
          <table className="ui-table" data-testid="heat-output">
            <thead>
              <tr>
                <th>{t('heat.spacing')}</th>
                <th>{t('heat.output')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(f.output ?? []).map((row, i, all) => {
                const change = (c: Partial<typeof row>) =>
                  saveFloor({ output: all.map((x, k) => (k === i ? { ...x, ...c } : x)) });
                return (
                  <tr key={i}>
                    <td>
                      <NumberField
                        label=""
                        ariaLabel={`${t('heat.spacing')} ${i + 1}`}
                        value={row.spacingMm}
                        onCommit={(spacingMm) => change({ spacingMm })}
                      />
                    </td>
                    <td>
                      <NumberField
                        label=""
                        ariaLabel={`${t('heat.output')} ${i + 1}`}
                        value={row.wPerM2}
                        onCommit={(wPerM2) => change({ wPerM2 })}
                      />
                    </td>
                    <td>
                      <Action
                        kind="danger"
                        small
                        onClick={() => saveFloor({ output: all.filter((_, k) => k !== i) })}
                      >
                        {t('action.delete')}
                      </Action>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <NewOutput onAdd={(row) => saveFloor({ output: [...(f.output ?? []), row] })} />
          <p className="hint">{t('heat.outputHint')}</p>
          <button
            disabled={!proposal.length}
            data-testid="heat-propose"
            onClick={() =>
              batch(
                proposal.map((x) => setRoomHeat(x)),
                t('heat.proposeStep'),
              )
            }
          >
            {t('heat.propose', { n: proposal.length })}
          </button>
          {!manifolds.length && <p className="hint">{t('heat.noManifold')}</p>}
          {manifolds.length > 0 && (
            <table className="ui-table" data-testid="heat-floor">
              <thead>
                <tr>
                  <th>{t('heat.room')}</th>
                  <th>{t('services.kind.manifold')}</th>
                  <th>{t('heat.spacing')}</th>
                  <th>{t('heat.need')}</th>
                  <th>{t('heat.loops')}</th>
                  <th>{t('heat.flow')}</th>
                  <th>{t('heat.drop')}</th>
                  <th>{t('heat.throttle')}</th>
                </tr>
              </thead>
              <tbody>
                {loss.rooms.map(({ roomId }) => {
                  const own = p.rooms[roomId]!.heat?.floor;
                  const row = floor.rooms.find((x) => x.roomId === roomId);
                  const loops = floor.loops.filter((x) => x.roomId === roomId);
                  const [first] = loops;
                  return (
                    <tr key={roomId}>
                      <td>
                        {roomName(roomId)}
                        {row?.issues.map((x) => (
                          <div key={x} className="error" data-testid={`floor-${x}`}>
                            {t(`heat.floorIssue.${x}`)}
                          </div>
                        ))}
                      </td>
                      <td>
                        <SelectField
                          label=""
                          ariaLabel={`${t('services.kind.manifold')} ${roomName(roomId)}`}
                          value={own?.manifoldId ?? ''}
                          options={[
                            ['', '—'],
                            ...manifolds.map((u) => [u.id, unitName(u.id)] as [string, string]),
                          ]}
                          onChange={(v) =>
                            saveRoom(roomId, {
                              floor: v
                                ? {
                                    spacingMm: f.output?.[0]?.spacingMm ?? 100,
                                    ...own,
                                    manifoldId: v as Id,
                                  }
                                : null,
                            })
                          }
                        />
                      </td>
                      <td>
                        {own && (
                          <NumberField
                            label=""
                            ariaLabel={`${t('heat.spacing')} ${roomName(roomId)}`}
                            value={own.spacingMm}
                            onCommit={(spacingMm) =>
                              saveRoom(roomId, { floor: { ...own, spacingMm } })
                            }
                          />
                        )}
                      </td>
                      <td>{row ? `${fmt(row.needWm2)} / ${fmt(row.outputWm2)}` : '—'}</td>
                      <td>{first ? `${loops.length} × ${fmt(first.lengthM, 1)} m` : '—'}</td>
                      <td>{fmt(first?.flowLMin ?? null, 2)}</td>
                      <td>{fmt(first?.dropKpa ?? null, 2)}</td>
                      <td>{fmt(first?.throttleKpa ?? null, 2)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                {floor.manifolds.map((m) => (
                  <tr key={m.unitId}>
                    <td colSpan={8} data-testid="heat-manifold">
                      {t('heat.manifold', {
                        name: unitName(m.unitId),
                        loops: m.loops,
                        pipe: fmt(m.pipeM, 1),
                        flow: fmt(m.flowLMin, 2),
                        drop: fmt(m.dropKpa, 2),
                      })}
                    </td>
                  </tr>
                ))}
              </tfoot>
            </table>
          )}
          <p className="hint">{t('heat.scope')}</p>
        </>
      )}
    </Window>
  );
}

function NewOutput(props: { onAdd: (row: { spacingMm: number; wPerM2: number }) => void }) {
  const { t } = useTranslation();
  const [spacing, setSpacing] = useState('');
  const [watts, setWatts] = useState('');
  const row = {
    spacingMm: toNumber(spacing),
    wPerM2: toNumber(watts),
  };
  return (
    <form
      className="heat-fields"
      onSubmit={(e) => {
        e.preventDefault();
        props.onAdd(row);
        setSpacing('');
        setWatts('');
      }}
    >
      <label>
        {t('heat.spacing')}
        <input
          inputMode="decimal"
          value={spacing}
          data-testid="heat-new-spacing"
          onChange={(e) => setSpacing(e.target.value)}
        />
      </label>
      <label>
        {t('heat.output')}
        <input
          inputMode="decimal"
          value={watts}
          data-testid="heat-new-output"
          onChange={(e) => setWatts(e.target.value)}
        />
      </label>
      <button disabled={!(row.spacingMm > 0 && row.wPerM2 > 0)} data-testid="heat-add-output">
        {t('heat.addOutput')}
      </button>
    </form>
  );
}
