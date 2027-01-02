import {
  EARTH_ENVIRONMENTS,
  EARTH_JOINT_KINDS,
  type EarthDetail,
  type EarthProtectionLayer,
  type EarthJointKind,
  type Id,
  removeEarthDetail,
  saveEarthDetail,
  setEarthDefault,
  setEarthJoint,
} from '@ed/core';
import { earthingPurchase } from '@ed/electrical';
import {
  type StripPathOptions,
  addRoutePath,
  foundationTakeoff,
  joinRouteCrossing,
  moveEarthJoint,
  stripPaths,
} from '@ed/geometry';
import { type EarthJoint, type EarthPoint, earthingNetwork } from '@ed/services';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { ClampDetail } from './ClampDetail';
import { EarthRules } from './EarthRules';
import { Disclosure } from './FoundationRuns';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import './foundation.css';
import { useFoundationMarks } from './foundationMarks';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const CLAMP_FIELD = {
  lengthMm: 'clampLength',
  maxWidthMm: 'clampWidth',
  screws: 'clampScrews',
} as const;
const NO_CLAMP = { name: '', code: '', count: 1, packSize: null };

/** Zemnič podle pasů, skutečné spoje v síti, jejich svorky a ochrana. */
export function EarthingJoints({
  joint,
  onJoint = () => undefined,
  jump,
}: {
  joint: Id | null;
  onJoint?: ((nodeId: Id | null) => void) | undefined;
  jump: (at: EarthPoint, x?: { edgeId?: Id }) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const marks = useFoundationMarks();
  const net = earthingNetwork(p);
  const lengthM = net.edges.reduce((s, e) => s + (e.medium === 'electrode' ? e.lengthM : 0), 0);
  const open = net.joints.filter((x) => x.issues.length).length;
  const { lines } = earthingPurchase(p);
  const chosen = net.joints.find((x) => x.nodeId === joint);
  const bend = net.bends.find((x) => x.nodeId === joint);
  return (
    <div className="foundation" data-testid="earthing-joints">
      <FollowStrips />
      {net.edges.length > 0 && (
        <>
          <h4>{t('earthwork.title')}</h4>
          <p data-testid="earthwork-summary">
            {[
              t('earthwork.length', { v: fmt(lengthM) }),
              net.closed !== null && t(net.closed ? 'earthwork.closed' : 'earthwork.notClosed'),
              t('earthwork.joints', { n: net.joints.length, open }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {net.openEnds.length > 0 && (
            <Disclosure
              reveal={false}
              testId="earth-ends"
              summary={t('earthwork.openEnds', { n: net.openEnds.length })}
            >
              <ul>
                {net.openEnds.map((x) => (
                  <li key={x.nodeId}>
                    {net.edges.find((e) => e.id === x.edgeId)!.label} · X {fmt(x.at.x, 0)}, Y{' '}
                    {fmt(x.at.y, 0)}{' '}
                    <Action small onClick={() => jump(x.at, { edgeId: x.edgeId })}>
                      {t('earthwork.show')}
                    </Action>
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
          {net.crossings.length > 0 && (
            <Disclosure
              reveal
              testId="earth-crossings"
              summary={t('earthwork.crossings', { n: net.crossings.length })}
            >
              <ul>
                {net.crossings.map((x) => (
                  <li key={x.edgeIds.join()}>
                    {x.edgeIds.map((id) => net.edges.find((e) => e.id === id)!.label).join(' × ')}{' '}
                    {x.gapMm > 1 ? (
                      t('earthwork.apart', { v: fmt(x.gapMm, 0) })
                    ) : (
                      <Action
                        small
                        data-testid="earth-join"
                        onClick={() => dispatch(joinRouteCrossing({ edgeIds: x.edgeIds }))}
                      >
                        {t('earthwork.joinHere')}
                      </Action>
                    )}
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
          <Disclosure
            reveal={open > 0 || !!joint}
            testId="earth-joint-list"
            summary={t('earthwork.list', { n: net.joints.length })}
          >
            {!net.joints.length && <p>{t('earthwork.noJoints')}</p>}
            <ul className="foundation-runs">
              {net.joints.map((x) => (
                <li key={x.nodeId}>
                  <button
                    type="button"
                    aria-pressed={x.nodeId === joint}
                    data-testid="earth-joint"
                    onClick={() => onJoint(x.nodeId === joint ? null : x.nodeId)}
                  >
                    <b>
                      {x.clamps.planned
                        ? t('earthwork.clamps.count', {
                            mark: marks.joint(x.nodeId),
                            n: x.clamps.fitted,
                          })
                        : marks.joint(x.nodeId)}{' '}
                      · {t(`earthwork.kind.${x.kind}`)}
                    </b>
                    <small>
                      {[
                        x.detail?.name,
                        t(`earthwork.env.${x.environment}`),
                        !x.issues.length && t('earthwork.ready'),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
            {chosen && <JointForm value={chosen} jump={jump} onJoint={onJoint} />}
          </Disclosure>
          {net.bends.length > 0 && (
            <Disclosure
              reveal={!!bend}
              testId="earth-bends"
              summary={t('earthwork.bends', { n: net.bends.length })}
            >
              {net.bends.some((x) => !x.arc) && <p className="hint">{t('earthwork.arcHint')}</p>}
              <ul>
                {net.bends.map((x) => (
                  <li key={x.nodeId}>
                    {fmt(x.deg, 0)}° · X {fmt(x.at.x, 0)}, Y {fmt(x.at.y, 0)}
                    {x.arc &&
                      ` · ${t(x.arc.fits ? 'earthwork.arc' : 'earthwork.arcTight', {
                        r: fmt(x.arc.radiusMm, 0),
                        mm: fmt(x.arc.savedMm, 0),
                      })}`}{' '}
                    <Action
                      small
                      data-testid="earth-split"
                      onClick={() => dispatch(setEarthJoint({ nodeId: x.nodeId, split: true }))}
                    >
                      {t('earthwork.split')}
                    </Action>
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
        </>
      )}
      <Details />
      {(net.edges.length > 0 || !!p.earthwork?.rules.length) && <EarthRules />}
      {lines.length > 0 && (
        <>
          <h4>{t('earthwork.buy')}</h4>
          <table className="ui-table" data-testid="earthwork-buy">
            <thead>
              <tr>
                <th>{t('budget.item')}</th>
                <th>{t('earthwork.joint')}</th>
                <th>{t('earthwork.qty')}</th>
                <th>{t('earthwork.packs')}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((x) => (
                <tr key={x.kind + x.name + x.code}>
                  <td>{[x.name, x.code].filter(Boolean).join(' · ')}</td>
                  <td>{x.joints}</td>
                  <td>{x.qty === null ? t('earthwork.unknown') : `${fmt(x.qty)} ${x.unit}`}</td>
                  <td>
                    {x.tooLong
                      ? t('earthwork.tooLong')
                      : x.packs
                        ? t('earthwork.pack', {
                            n: x.packs.count,
                            size: fmt(x.packs.size),
                            unit: x.unit,
                            rest: fmt(x.packs.rest),
                          })
                        : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

function JointForm({
  value: x,
  jump,
  onJoint,
}: {
  value: EarthJoint;
  onJoint: (nodeId: Id) => void;
  jump: (at: EarthPoint, x?: { edgeId?: Id }) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  return (
    <div data-testid="earth-joint-form">
      <p>{x.materials.map((m) => m ?? '?').join(' + ')}</p>
      <SelectField
        label={t('earthwork.detail')}
        value={x.own ? x.detail!.id : ''}
        testId="earth-joint-detail"
        options={[
          [
            '',
            t('earthwork.byDefault', {
              name:
                p.earthwork?.details.find((d) => d.id === p.earthwork!.defaults[x.kind])?.name ??
                t('earthwork.unset'),
            }),
          ],
          ...(p.earthwork?.details ?? [])
            .filter((d) => d.kinds.includes(x.kind))
            .map((d): [string, string] => [d.id, d.name]),
        ]}
        onChange={(v) =>
          dispatch(setEarthJoint({ nodeId: x.nodeId, detailId: (v || null) as Id | null }))
        }
      />
      {x.own && <p className="hint">{t('earthwork.ownNote')}</p>}
      {x.issues.length > 0 && (
        <ul data-testid="earth-joint-issues">
          {x.issues.map((k) => (
            <li key={k}>{t(`earthwork.issue.${k}`)}</li>
          ))}
        </ul>
      )}
      <ClampDetail key={`detail-${x.nodeId}`} joint={x} onJoint={onJoint} />
      {x.kind === 'splice' && <SplicePlace key={x.nodeId} nodeId={x.nodeId} />}
      <div className="foundation-picks">
        <Action small onClick={() => jump(x.at, { edgeId: x.edgeIds[0]! })}>
          {t('earthwork.show')}
        </Action>
        {x.kind === 'splice' && (
          <Action small onClick={() => dispatch(setEarthJoint({ nodeId: x.nodeId, split: false }))}>
            {t('earthwork.unsplit')}
          </Action>
        )}
      </div>
    </div>
  );
}

/** Zámek a posun místa podélného spoje; posunutý spoj další návrh dělení nechá být. */
function SplicePlace({ nodeId }: { nodeId: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [by, setBy] = useState('');
  const auto = p.earthwork?.joints[nodeId]?.auto;
  const mm = toNumber(by || 'x');
  return (
    <>
      {auto && (
        <>
          <p className="hint">{t('earthwork.cut.auto')}</p>
          <Action
            small
            data-testid="earth-joint-lock"
            onClick={() => dispatch(setEarthJoint({ nodeId, lock: true }))}
          >
            {t('earthwork.cut.lock')}
          </Action>
        </>
      )}
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          dispatch(moveEarthJoint({ nodeId, byMm: mm }));
          setBy('');
        }}
      >
        <label>
          {t('earthwork.cut.move')}
          <input
            value={by}
            inputMode="decimal"
            data-testid="earth-joint-by"
            onChange={(e) => setBy(e.target.value)}
          />
        </label>
        <button disabled={!Number.isFinite(mm) || mm === 0} data-testid="earth-joint-move">
          {t('earthwork.cut.moveDo')}
        </button>
      </form>
    </>
  );
}

function FollowStrips() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const strips = foundationTakeoff(p).strips.filter((x) => x.runs.length);
  const [d, set] = useState({
    from: 'axis' as StripPathOptions['from'],
    insetMm: '',
    aboveMm: '',
    material: '',
    runId: '',
  });
  if (!strips.length) return null;
  const inset = d.from === 'face' && !d.runId ? toNumber(d.insetMm || 'x') : 0;
  const above = toNumber(d.aboveMm || 'x');
  const ready = Number.isFinite(inset) && Number.isFinite(above) && !!d.material.trim();
  const paths = ready
    ? stripPaths(p, {
        from: d.from,
        insetMm: inset,
        aboveMm: above,
        ...(d.runId && { runId: d.runId as Id }),
      })
    : [];
  const field = (k: 'insetMm' | 'aboveMm' | 'material', label: string) => (
    <label>
      {label}
      <input
        value={d[k]}
        {...(k !== 'material' && { inputMode: 'decimal' as const })}
        data-testid={`earth-strip-${k}`}
        onChange={(e) => set({ ...d, [k]: e.target.value })}
      />
    </label>
  );
  return (
    <>
      <h4>{t('earthwork.strips.title')}</h4>
      <form
        className="heat-fields"
        data-testid="earth-strips"
        onSubmit={(e) => {
          e.preventDefault();
          for (const x of paths)
            dispatch(
              addRoutePath({
                floorId: x.floorId,
                points: x.points,
                laying: 'floorConduit',
                zMm: x.points[0]!.zMm,
                closed: x.closed,
                pipe: {
                  discipline: 'earthing',
                  medium: 'electrode',
                  material: d.material.trim(),
                },
              }),
            );
        }}
      >
        <SelectField
          label={t('earthwork.strips.run')}
          value={d.runId}
          testId="earth-strip-run"
          options={[
            ['', t('earthwork.strips.loop')],
            ...strips.flatMap(({ strip, runs }) =>
              runs.map((r, i): [string, string] => [
                r.id,
                `${strip.name} ${i + 1} · ${fmt(r.axisM)} m`,
              ]),
            ),
          ]}
          onChange={(runId) => set({ ...d, runId })}
        />
        {!d.runId && (
          <SelectField
            label={t('earthwork.strips.from')}
            value={d.from}
            testId="earth-strip-from"
            options={[
              ['axis', t('earthwork.strips.axis')],
              ['face', t('earthwork.strips.face')],
            ]}
            onChange={(v) => set({ ...d, from: v as StripPathOptions['from'] })}
          />
        )}
        {!d.runId && d.from === 'face' && field('insetMm', t('earthwork.strips.inset'))}
        {field('aboveMm', t('earthwork.strips.above'))}
        {field('material', t('earthwork.strips.material'))}
        <button disabled={!paths.length} data-testid="earth-strip-add">
          {t('earthwork.strips.add')}
        </button>
      </form>
      {ready && !paths.length && <p role="alert">{t('earthwork.strips.none')}</p>}
    </>
  );
}

function Details() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<EarthJointKind>('splice');
  const details = p.earthwork?.details ?? [];
  return (
    <Disclosure
      reveal={false}
      testId="earth-details"
      summary={t('earthwork.details', { n: details.length })}
    >
      <p className="hint">{t('earthwork.detailsHint')}</p>
      {details.map((x) => (
        <Detail key={x.id} value={x} />
      ))}
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const free = !p.earthwork?.defaults[kind];
          dispatch(saveEarthDetail({ name: name.trim(), kinds: [kind], asDefault: free }));
          setName('');
        }}
      >
        <label>
          {t('earthwork.field.name')}
          <input
            value={name}
            data-testid="earth-detail-name"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <SelectField
          label={t('earthwork.field.kinds')}
          value={kind}
          testId="earth-detail-kind"
          options={EARTH_JOINT_KINDS.map((k) => [k, t(`earthwork.kind.${k}`)])}
          onChange={(v) => setKind(v as EarthJointKind)}
        />
        <button disabled={!name.trim()} data-testid="earth-detail-add">
          {t('earthwork.addDetail')}
        </button>
      </form>
    </Disclosure>
  );
}

const PROFILE_FIELDS = [
  'stripMinMm',
  'stripMaxMm',
  'thickMinMm',
  'thickMaxMm',
  'wireMinMm',
  'wireMaxMm',
] as const;
/** Jeden výrobek ochrany spoje a jeho spotřeba. */
function Layer(props: {
  value: EarthProtectionLayer;
  testId: string;
  onSave: (v: Partial<EarthProtectionLayer>) => void;
  onClear: (k: 'perM' | 'wrap') => void;
}) {
  const { t } = useTranslation();
  const { value: x, onSave } = props;
  const id = (k: string) => `earth-${props.testId}${k}`;
  return (
    <>
      <TextField
        label={t('earthwork.field.product')}
        value={x.name}
        testId={id('protection-name')}
        onCommit={(v) => v.trim() && onSave({ name: v.trim() })}
      />
      <SelectField
        label={t('earthwork.field.unit')}
        value={x.unit}
        testId={id('unit')}
        options={(['m', 'g', 'ks'] as const).map((k) => [k, k])}
        // jiná jednotka jsou jiná čísla
        onChange={(v) =>
          onSave({ unit: v as EarthProtectionLayer['unit'], perJoint: null, packSize: null })
        }
      />
      {(['perJoint', 'packSize'] as const).map((k) => (
        <OptionalNumberField
          key={k}
          label={`${t(`earthwork.field.${k}`)} (${x.unit})`}
          min={0.001}
          value={x[k]}
          placeholder={t('foundation.unset')}
          testId={id(k)}
          onCommit={(v) => onSave({ [k]: v })}
        />
      ))}
      <OptionalNumberField
        label={t('earthwork.field.perM')}
        min={0}
        value={x.perM ?? null}
        placeholder={t('foundation.unset')}
        testId={id('perM')}
        onCommit={(v) => (v ? onSave({ perM: v }) : props.onClear('perM'))}
      />
      {x.unit === 'm' && (
        <label>
          <input
            type="checkbox"
            checked={!!x.wrap}
            data-testid={id('wrap')}
            onChange={(e) => {
              if (!e.target.checked) props.onClear('wrap');
              else
                onSave({ wrap: { girthMm: null, widthMm: null, overlapMm: null, layers: null } });
            }}
          />
          {t('earthwork.field.wrap')}
        </label>
      )}
      {x.unit === 'm' &&
        x.wrap &&
        (['girthMm', 'widthMm', 'overlapMm', 'layers'] as const).map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`earthwork.field.wrap_${k}`)}
            placeholder={t('foundation.unset')}
            min={k === 'overlapMm' ? 0 : 1}
            integer={k === 'layers'}
            value={x.wrap![k]}
            testId={id(`wrap-${k}`)}
            onCommit={(v) => onSave({ wrap: { ...x.wrap!, [k]: v } })}
          />
        ))}
    </>
  );
}
function Detail({ value: x }: { value: EarthDetail }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const save = (c: Partial<Omit<EarthDetail, 'id'>>) =>
    dispatch(saveEarthDetail({ id: x.id, ...c }));
  const { clamp, protection } = x;
  const setClamp = (c: Partial<NonNullable<EarthDetail['clamp']>>) => {
    const next = { ...(clamp ?? NO_CLAMP), ...c };
    save({ clamp: next.name ? next : null });
  };
  const joints = earthingNetwork(p).joints;
  const toggle = <T,>(list: readonly T[], v: T, on: boolean) =>
    on ? [...list, v] : list.filter((k) => k !== v);
  return (
    <details data-testid="earth-detail">
      <summary>
        {x.name} · {x.kinds.map((k) => t(`earthwork.kind.${k}`)).join(', ')}
      </summary>
      <div className="heat-fields">
        <TextField
          label={t('earthwork.field.name')}
          value={x.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        <TextField
          label={t('earthwork.field.clamp')}
          value={clamp?.name ?? ''}
          placeholder={t('earthwork.noClamp')}
          testId="earth-clamp"
          onCommit={(v) => setClamp({ name: v.trim() })}
        />
        {clamp && (
          <>
            <TextField
              label={t('earthwork.field.clampCode')}
              value={clamp.code}
              onCommit={(v) => setClamp({ code: v.trim() })}
            />
            <NumberField
              label={t('earthwork.field.clampCount')}
              integer
              min={1}
              value={clamp.count}
              testId="earth-clamp-count"
              onCommit={(count) => setClamp({ count })}
            />
            <OptionalNumberField
              label={t('earthwork.field.clampPack')}
              integer
              min={1}
              value={clamp.packSize}
              placeholder={t('foundation.unset')}
              onCommit={(packSize) => setClamp({ packSize })}
            />
            {(['lengthMm', 'maxWidthMm', 'screws'] as const).map((k) => (
              <OptionalNumberField
                key={k}
                label={t(`earthwork.field.${CLAMP_FIELD[k]}`)}
                min={1}
                integer={k === 'screws'}
                value={clamp[k] ?? null}
                placeholder={t('foundation.unset')}
                testId={`earth-clamp-${k}`}
                onCommit={(v) => {
                  const rest = { ...clamp };
                  delete rest[k];
                  save({ clamp: v === null ? rest : { ...rest, [k]: v } });
                }}
              />
            ))}
            {PROFILE_FIELDS.map((k) => (
              <OptionalNumberField
                key={k}
                label={t(`earthwork.field.${k}`)}
                min={0.1}
                value={clamp.profile?.[k] ?? null}
                placeholder={t('foundation.unset')}
                testId={`earth-profile-${k}`}
                onCommit={(v) => {
                  const profile = { ...clamp.profile };
                  delete profile[k];
                  if (v !== null) profile[k] = v;
                  const rest = { ...clamp };
                  delete rest.profile;
                  save({ clamp: Object.keys(profile).length ? { ...rest, profile } : rest });
                }}
              />
            ))}
          </>
        )}
        <OptionalNumberField
          label={t('earthwork.field.lapMm')}
          min={0}
          value={x.lapMm}
          placeholder={t('foundation.unset')}
          testId="earth-lap"
          onCommit={(lapMm) => save({ lapMm })}
        />
        <SelectField
          label={t('earthwork.field.protection')}
          value={protection.kind}
          testId="earth-protection"
          options={(['unset', 'none', 'product'] as const).map((k) => [
            k,
            t(`earthwork.protection.${k}`),
          ])}
          onChange={(kind) =>
            save({
              protection:
                kind === 'product'
                  ? {
                      kind,
                      name: t('earthwork.bom.protection'),
                      unit: 'm',
                      perJoint: null,
                      packSize: null,
                    }
                  : { kind: kind as 'unset' | 'none' },
            })
          }
        />
        {protection.kind === 'product' && (
          <>
            <Layer
              value={protection}
              testId=""
              onSave={(v) => save({ protection: { ...protection, ...v } })}
              onClear={(k) => {
                const rest = { ...protection };
                delete rest[k];
                save({ protection: rest });
              }}
            />
            <OptionalNumberField
              label={t('earthwork.field.overMm')}
              min={0}
              value={protection.overMm ?? null}
              placeholder={t('foundation.unset')}
              testId="earth-overMm"
              onCommit={(v) => {
                const rest = { ...protection };
                delete rest.overMm;
                save({ protection: v === null ? rest : { ...rest, overMm: v } });
              }}
            />
            {(protection.layers ?? []).map((v, i) => {
              const put = (next: EarthProtectionLayer) =>
                save({
                  protection: {
                    ...protection,
                    layers: protection.layers!.map((old, n) => (n === i ? next : old)),
                  },
                });
              return (
                <fieldset key={i} data-testid="earth-layer">
                  <legend>{t('earthwork.layer', { n: i + 2 })}</legend>
                  <Layer
                    value={v}
                    testId={`${i + 2}-`}
                    onSave={(c) => put({ ...v, ...c })}
                    onClear={(k) => {
                      const rest = { ...v };
                      delete rest[k];
                      put(rest);
                    }}
                  />
                  <Action
                    small
                    kind="danger"
                    onClick={() => {
                      const { layers, ...rest } = protection;
                      const left = layers!.filter((_, n) => n !== i);
                      save({ protection: left.length ? { ...rest, layers: left } : rest });
                    }}
                  >
                    {t('earthwork.removeLayer')}
                  </Action>
                </fieldset>
              );
            })}
            <Action
              small
              data-testid="earth-layer-add"
              disabled={(protection.layers?.length ?? 0) >= 10}
              onClick={() =>
                save({
                  protection: {
                    ...protection,
                    layers: [
                      ...(protection.layers ?? []),
                      {
                        name: t('earthwork.bom.protection'),
                        unit: 'ks',
                        perJoint: null,
                        packSize: null,
                      },
                    ],
                  },
                })
              }
            >
              {t('earthwork.addLayer')}
            </Action>
          </>
        )}
        <TextField
          label={t('earthwork.field.materials')}
          value={x.materials.join('; ')}
          placeholder={t('earthwork.materialsHint')}
          testId="earth-materials"
          onCommit={(v) =>
            save({
              materials: [
                ...new Set(
                  v
                    .split(';')
                    .map((m) => m.trim())
                    .filter(Boolean),
                ),
              ],
            })
          }
        />
        <TextField
          label={t('earthwork.field.source')}
          value={x.source}
          onCommit={(v) => save({ source: v.trim() })}
        />
      </div>
      <h5>{t('earthwork.field.environments')}</h5>
      <div className="foundation-faces">
        {EARTH_ENVIRONMENTS.map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={x.environments.includes(k)}
              data-testid={`earth-env-${k}`}
              onChange={(e) => save({ environments: toggle(x.environments, k, e.target.checked) })}
            />
            {t(`earthwork.env.${k}`)}
          </label>
        ))}
      </div>
      <h5>{t('earthwork.field.kinds')}</h5>
      <div className="foundation-faces">
        {EARTH_JOINT_KINDS.map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={x.kinds.includes(k)}
              disabled={x.kinds.length === 1 && x.kinds[0] === k}
              onChange={(e) => save({ kinds: toggle(x.kinds, k, e.target.checked) })}
            />
            {t(`earthwork.kind.${k}`)}
          </label>
        ))}
      </div>
      {x.kinds.map((k) => {
        const same = joints.filter((j) => j.kind === k);
        return (
          <label key={k} className="foundation-check">
            <input
              type="checkbox"
              checked={p.earthwork?.defaults[k] === x.id}
              onChange={(e) =>
                dispatch(setEarthDefault({ kind: k, detailId: e.target.checked ? x.id : null }))
              }
            />
            {t('earthwork.useFor', { kind: t(`earthwork.kind.${k}`) })} (
            {t('earthwork.useCount', {
              n: same.filter((j) => !j.own).length,
              own: same.filter((j) => j.own).length,
            })}
            )
          </label>
        );
      })}
      <Action small kind="danger" onClick={() => dispatch(removeEarthDetail({ id: x.id }))}>
        {t('earthwork.removeDetail')}
      </Action>
    </details>
  );
}
