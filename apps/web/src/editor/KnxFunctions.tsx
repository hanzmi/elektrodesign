import {
  CENTRAL_ROLES,
  type CentralRole,
  type GaRole,
  type Id,
  type KnxFunction,
  type KnxMoment,
  type KnxScene,
  type KnxSceneState,
  type KnxScope,
  SCENE_ROLES,
  type SceneRole,
} from '@ed/core';
import {
  type KnxFunctionData,
  type KnxFunctionRow,
  type KnxIndex,
  knxFunctionReport,
  removeKnxFunction,
  setKnxFunction,
} from '@ed/electrical';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { deviceCaption } from '../proposalText';
import { useProjectStore } from '../store';
import { useCircuitLabels } from './circuit-labels';
import { NumberField, SelectField, TextField } from './fields';
import { Action } from '../ui/controls';

type Of<K extends KnxFunction['kind']> = Extract<KnxFunction, { kind: K }>;

const scopeKey = (s: KnxScope): string =>
  s.kind === 'project' ? '' : s.kind === 'floor' ? `floor:${s.floorId}` : `room:${s.roomId}`;
const scopeOf = (key: string): KnxScope => {
  const [kind, id] = key.split(':') as [string, Id | undefined];
  if (!id) return { kind: 'project' };
  return kind === 'floor' ? { kind, floorId: id } : { kind: 'room', roomId: id };
};
/** Výchozí hodnota role v nové scéně; uživatel ji hned upraví. */
const START: Record<SceneRole, number | string> = {
  'light.switch': 1,
  'light.value': 100,
  'light.cct': 3000,
  'colour.rgb': '#ffffff',
  'colour.rgbw': '#000000ff',
  'blind.position': 100,
  'blind.slat': 50,
};
const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Obsah funkce bez údajů entity, jak ho čeká příkaz. */
function dataOf(f: KnxFunction): KnxFunctionData {
  const own = Object.entries(f).filter(([k]) => !['id', 'origin', 'locked'].includes(k));
  return Object.fromEntries(own) as KnxFunctionData;
}

function useFunctions() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  return {
    t,
    p,
    dispatch,
    nameOf: (id: Id) => deviceCaption(p, id, byCode, labels),
    save: (f: KnxFunction, change: Partial<KnxFunctionData>) =>
      dispatch(setKnxFunction({ id: f.id, data: { ...dataOf(f), ...change } as KnxFunctionData })),
    scopes: [
      ['', t('knxFn.scope.project')],
      ...p.floorOrder.map((id): [string, string] => [`floor:${id}`, p.floors[id]!.name]),
      ...Object.values(p.rooms)
        .map((r): [string, string] => [
          `room:${r.id}`,
          [r.number, r.name].filter(Boolean).join(' '),
        ])
        .sort((a, b) => a[1].localeCompare(b[1], 'cs', { numeric: true })),
    ] as [string, string][],
  };
}

/** Centrální povely, scény, zpožděné vypnutí a časové programy KNX. */
export function KnxFunctions(props: { index: KnxIndex }) {
  const { t, p, dispatch, nameOf, scopes } = useFunctions();
  const { byCode } = useCatalog();
  const rows = useMemo(
    () => knxFunctionReport(p, (c) => byCode.get(c) ?? null, props.index),
    [p, byCode, props.index],
  );
  const [role, setRole] = useState<CentralRole>('light.switch');
  const [scope, setScope] = useState('');
  const placed = scopes.find(([k]) => k === scope)?.[1] ?? '';
  const runnable = rows.filter(
    (r) => r.function.kind === 'central' || r.function.kind === 'scenes',
  );
  const delayed = new Set(
    rows.flatMap((r) => (r.function.kind === 'offDelay' ? [r.function.deviceId] : [])),
  );
  const delayable = props.index.elements.filter(
    (e) => (e.kind === 'light' || e.kind === 'motion') && !e.deviceIds.some((d) => delayed.has(d)),
  );

  return (
    <section data-testid="knx-functions">
      <h3>{t('knxFn.title')}</h3>
      <p className="hint">{t('knxFn.hint')}</p>
      <div className="knx-ga-tools">
        <SelectField
          label={t('knxFn.command')}
          testId="knx-fn-role"
          value={role}
          options={CENTRAL_ROLES.map((r) => [r, t(`knxFn.role.${r.replace('.', '_')}`)])}
          onChange={(v) => setRole(v as CentralRole)}
        />
        <SelectField
          label={t('knxFn.scopeLabel')}
          testId="knx-fn-scope"
          value={scope}
          options={scopes}
          onChange={setScope}
        />
        <button
          data-testid="knx-fn-add-central"
          onClick={() =>
            dispatch(
              setKnxFunction({
                data: {
                  kind: 'central',
                  name: `${placed} – ${t(`knxFn.role.${role.replace('.', '_')}`)}`,
                  scope: scopeOf(scope),
                  role,
                  except: [],
                },
              }),
            )
          }
        >
          {t('knxFn.addCentral')}
        </button>
        <button
          data-testid="knx-fn-add-scenes"
          onClick={() =>
            dispatch(
              setKnxFunction({
                data: {
                  kind: 'scenes',
                  name: `${placed} – ${t('knxFn.scenes')}`,
                  scope: scopeOf(scope),
                  scenes: [{ number: 1, name: t('knxFn.sceneName', { n: 1 }), states: [] }],
                },
              }),
            )
          }
        >
          {t('knxFn.addScenes')}
        </button>
        <SelectField
          label={t('knxFn.addDelay')}
          testId="knx-fn-add-delay"
          value=""
          options={[
            ['', '–'],
            ...delayable.map((e): [string, string] => [e.deviceId, nameOf(e.deviceId)]),
          ]}
          onChange={(id) =>
            id &&
            dispatch(
              setKnxFunction({ data: { kind: 'offDelay', deviceId: id as Id, seconds: 120 } }),
            )
          }
        />
        <button
          data-testid="knx-fn-add-schedule"
          disabled={runnable.length === 0}
          onClick={() => {
            const f = runnable[0]!.function;
            dispatch(
              setKnxFunction({
                data: {
                  kind: 'schedule',
                  name: t('knxFn.schedule'),
                  days: [1, 2, 3, 4, 5, 6, 7],
                  at: { kind: 'time', minutes: 22 * 60 },
                  functionId: f.id,
                  value: f.kind === 'scenes' ? (f.scenes[0]?.number ?? 1) : 0,
                },
              }),
            );
          }}
        >
          {t('knxFn.addSchedule')}
        </button>
      </div>
      {rows.map((row) => (
        <Card key={row.id} row={row} index={props.index} />
      ))}
    </section>
  );
}

function Card({ row, index }: { row: KnxFunctionRow; index: KnxIndex }) {
  const { t, dispatch, nameOf, save } = useFunctions();
  const f = row.function;
  const title = f.kind === 'offDelay' ? nameOf(f.deviceId) : f.name;
  return (
    <div className="knx-line" data-testid={`knx-fn-${f.kind}`}>
      <h4>
        {t(`knxFn.kind.${f.kind}`)}: {title}{' '}
        {row.address && <code data-testid="knx-fn-address">{row.address}</code>}
      </h4>
      <fieldset className="plain" disabled={f.locked}>
        <div className="knx-ga-tools">
          {f.kind !== 'offDelay' && (
            <TextField
              label={t('knx.name')}
              value={f.name}
              testId="knx-fn-name"
              onCommit={(name) => save(f, { name })}
            />
          )}
          {f.kind === 'central' && <Central f={f} row={row} index={index} />}
          {f.kind === 'scenes' && <ScopeField f={f} />}
          {f.kind === 'offDelay' && (
            <NumberField
              label={t('knxFn.seconds')}
              value={f.seconds}
              testId="knx-fn-seconds"
              onCommit={(seconds) => save(f, { seconds })}
            />
          )}
          {f.kind === 'schedule' && <Schedule f={f} />}
          <Action
            kind="danger"
            data-testid="knx-fn-remove"
            onClick={() => dispatch(removeKnxFunction({ id: f.id }))}
          >
            {t('knxFn.remove')}
          </Action>
        </div>
        {f.kind === 'scenes' && <Scenes f={f} index={index} />}
      </fieldset>
      {row.issues.length > 0 && (
        <ul className="proposal-warnings">
          {row.issues.map((x) => (
            <li key={x} data-code={x}>
              {t(`knxFn.issue.${x}`)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ScopeField({ f }: { f: Of<'central'> | Of<'scenes'> }) {
  const { t, scopes, save } = useFunctions();
  const value = scopeKey(f.scope);
  return (
    <SelectField
      label={t('knxFn.scopeLabel')}
      value={value}
      options={scopes.some(([k]) => k === value) ? scopes : [[value, '?'], ...scopes]}
      onChange={(k) => save(f, { scope: scopeOf(k) })}
    />
  );
}

function Central({ f, row, index }: { f: Of<'central'>; row: KnxFunctionRow; index: KnxIndex }) {
  const { t, nameOf, save } = useFunctions();
  const members = new Set(row.members.map((e) => e.key));
  const excluded = index.elements.filter((e) => e.deviceIds.some((d) => f.except.includes(d)));
  const listed = index.elements.filter((e) => members.has(e.key) || excluded.includes(e));
  return (
    <>
      <ScopeField f={f} />
      <details data-testid="knx-fn-members">
        <summary>{t('knxFn.members', { count: row.members.length })}</summary>
        {listed.map((e) => (
          <label className="check" key={e.key}>
            <input
              type="checkbox"
              checked={members.has(e.key)}
              onChange={(x) =>
                save(f, {
                  except: x.target.checked
                    ? f.except.filter((d) => !e.deviceIds.includes(d))
                    : [...f.except, e.deviceId],
                })
              }
            />
            <span>{nameOf(e.deviceId)}</span>
          </label>
        ))}
      </details>
    </>
  );
}

function Schedule({ f }: { f: Of<'schedule'> }) {
  const { t, p, save } = useFunctions();
  const run = p.knxFunctions[f.functionId];
  const options = Object.values(p.knxFunctions).flatMap((x): [string, string][] =>
    x.kind === 'central' || x.kind === 'scenes' ? [[x.id, x.name]] : [],
  );
  const at = f.at;
  const setAt = (next: KnxMoment) => save(f, { at: next });
  return (
    <>
      <div className="knx-days" role="group" aria-label={t('knxFn.days')}>
        {[1, 2, 3, 4, 5, 6, 7].map((d) => (
          <button
            key={d}
            aria-pressed={f.days.includes(d)}
            disabled={f.days.length === 1 && f.days[0] === d}
            onClick={() =>
              save(f, {
                days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d],
              })
            }
          >
            {t(`knxFn.day.${d}`)}
          </button>
        ))}
      </div>
      <SelectField
        label={t('knxFn.at')}
        testId="knx-fn-at"
        value={at.kind}
        options={(['time', 'sunrise', 'sunset'] as const).map((k) => [k, t(`knxFn.moment.${k}`)])}
        onChange={(k) =>
          setAt(
            k === 'time'
              ? { kind: 'time', minutes: 22 * 60 }
              : { kind: k as 'sunrise' | 'sunset', offsetMin: 0 },
          )
        }
      />
      {at.kind === 'time' ? (
        <input
          type="time"
          aria-label={t('knxFn.moment.time')}
          value={hhmm(at.minutes)}
          onChange={(e) => {
            const [h, m] = e.target.value.split(':').map(Number);
            if (h !== undefined && m !== undefined) setAt({ kind: 'time', minutes: h * 60 + m });
          }}
        />
      ) : (
        <NumberField
          label={t('knxFn.offset')}
          value={at.offsetMin}
          onCommit={(offsetMin) => setAt({ ...at, offsetMin })}
        />
      )}
      <SelectField
        label={t('knxFn.runs')}
        testId="knx-fn-runs"
        value={f.functionId}
        options={options}
        onChange={(id) => {
          const next = p.knxFunctions[id as Id];
          save(f, {
            functionId: id as Id,
            value: next?.kind === 'scenes' ? (next.scenes[0]?.number ?? 1) : 0,
          });
        }}
      />
      {run?.kind === 'scenes' ? (
        <SelectField
          label={t('knxFn.scene')}
          value={String(f.value)}
          options={run.scenes.map((s) => [String(s.number), `${s.number} ${s.name}`])}
          onChange={(v) => save(f, { value: Number(v) })}
        />
      ) : run?.kind === 'central' ? (
        <Value role={run.role} value={f.value} set={(v) => save(f, { value: Number(v) })} />
      ) : null}
    </>
  );
}

function Value(props: {
  role: GaRole;
  value: number | string;
  set: (v: number | string) => void;
}): ReactNode {
  const { t } = useTranslation();
  const { role, value, set } = props;
  const label = t('knxFn.value');
  if (role === 'light.switch' || role === 'blind.move')
    return (
      <SelectField
        label={label}
        value={String(value)}
        options={(['0', '1'] as const).map((v) => [
          v,
          t(`knxFn.${role === 'light.switch' ? 'switch' : 'move'}.${v}`),
        ])}
        onChange={(v) => set(Number(v))}
      />
    );
  if (role === 'colour.rgb' || role === 'colour.rgbw') {
    const s = String(value);
    return (
      <>
        <input
          type="color"
          aria-label={t('knxFn.colour')}
          value={s.slice(0, 7)}
          onChange={(e) => set(e.target.value + s.slice(7))}
        />
        {role === 'colour.rgbw' && (
          <NumberField
            label={t('knxFn.white')}
            value={Math.round((parseInt(s.slice(7), 16) / 255) * 100)}
            onCommit={(v) => {
              const byte = Math.round((Math.min(100, Math.max(0, v)) / 100) * 255);
              set(s.slice(0, 7) + byte.toString(16).padStart(2, '0'));
            }}
          />
        )}
      </>
    );
  }
  return (
    <NumberField
      label={`${label} (${role === 'light.cct' ? 'K' : '%'})`}
      value={Number(value)}
      onCommit={(v) => set(Math.round(v))}
    />
  );
}

function Scenes({ f, index }: { f: Of<'scenes'>; index: KnxIndex }) {
  const { t, nameOf, save } = useFunctions();
  const edit = (number: number, change: (s: KnxScene) => KnxScene) =>
    save(f, { scenes: f.scenes.map((s) => (s.number === number ? change(s) : s)) });
  const offers = index.elements.flatMap((e) =>
    e.roles.flatMap(({ role }) => {
      const known = SCENE_ROLES.find((r) => r === role);
      return known ? [{ deviceId: e.deviceId, role: known }] : [];
    }),
  );
  const key = (s: Pick<KnxSceneState, 'deviceId' | 'role'>) => `${s.deviceId}#${s.role}`;
  const roleText = (r: SceneRole) => t(`knxFn.sceneRole.${r.replace('.', '_')}`);
  const free = Array.from({ length: 64 }, (_, i) => i + 1).find(
    (n) => !f.scenes.some((s) => s.number === n),
  );
  return (
    <>
      {f.scenes.map((s) => {
        const taken = new Set(s.states.map(key));
        return (
          <div key={s.number} className="knx-scene" data-testid="knx-scene">
            <div className="knx-ga-tools">
              <strong>{t('knxFn.sceneName', { n: s.number })}</strong>
              <TextField
                label={t('knx.name')}
                value={s.name}
                testId="knx-scene-name"
                onCommit={(name) => edit(s.number, (x) => ({ ...x, name }))}
              />
              <SelectField
                label={t('knxFn.addState')}
                testId="knx-scene-add"
                value=""
                options={[
                  ['', '–'],
                  ...offers
                    .filter((o) => !taken.has(key(o)))
                    .map((o): [string, string] => [
                      key(o),
                      `${nameOf(o.deviceId)} · ${roleText(o.role)}`,
                    ]),
                ]}
                onChange={(k) => {
                  const o = offers.find((x) => key(x) === k);
                  if (o)
                    edit(s.number, (x) => ({
                      ...x,
                      states: [...x.states, { ...o, value: START[o.role] }],
                    }));
                }}
              />
              <button
                onClick={() => save(f, { scenes: f.scenes.filter((x) => x.number !== s.number) })}
              >
                {t('knxFn.removeScene')}
              </button>
            </div>
            {s.states.map((x) => (
              <div className="knx-ga-tools" key={key(x)} data-testid="knx-scene-state">
                <span>
                  {nameOf(x.deviceId)} · {roleText(x.role)}
                </span>
                <Value
                  role={x.role}
                  value={x.value}
                  set={(value) =>
                    edit(s.number, (y) => ({
                      ...y,
                      states: y.states.map((z) => (key(z) === key(x) ? { ...z, value } : z)),
                    }))
                  }
                />
                <button
                  aria-label={t('knxFn.removeState')}
                  onClick={() =>
                    edit(s.number, (y) => ({
                      ...y,
                      states: y.states.filter((z) => key(z) !== key(x)),
                    }))
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        );
      })}
      {free !== undefined && (
        <button
          data-testid="knx-scene-new"
          onClick={() =>
            save(f, {
              scenes: [
                ...f.scenes,
                { number: free, name: t('knxFn.sceneName', { n: free }), states: [] },
              ],
            })
          }
        >
          {t('knxFn.newScene')}
        </button>
      )}
    </>
  );
}
