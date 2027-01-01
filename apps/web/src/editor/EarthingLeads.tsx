import {
  EARTH_FINISHES,
  EARTH_LEAD_ITEMS,
  EARTH_LEAD_PURPOSES,
  type EarthLeadItemKind,
  type EarthLeadPurpose,
  type Id,
  type Point,
  type Project,
  removeEarthLead,
  saveEarthLead,
} from '@ed/core';
import { type EarthLeadInfo, earthLeads, freeLeadEnds } from '@ed/electrical';
import { addEarthLead, moveRouteNode, projectOnSegment, resolveDevice } from '@ed/geometry';
import { type EarthPoint, earthingNetwork, isEarthingUnit } from '@ed/services';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { ClampDetail } from './ClampDetail';
import { Disclosure } from './FoundationRuns';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import './foundation.css';
import { useFoundationMarks } from './foundationMarks';

const fmt = (n: number, digits = 0) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const long = (k: EarthLeadItemKind) => k === 'sleeve' || k === 'guard';

/** Spojení s nákresem: vybraný vývod a kliknutí na zemnič. */
export interface LeadView {
  selected: Id | null;
  onSelect: (id: Id | null) => void;
  picking: boolean;
  pick: (done: ((at: Point) => void) | null) => void;
}

/** Prvky, ke kterým vývod s tímto účelem dává smysl vést. */
function useTargets(purpose: EarthLeadPurpose): [string, string][] {
  const { t } = useTranslation();
  const { byCode } = useCatalog();
  const { project: p } = useProjectStore();
  if (purpose === 'spare') return [];
  const panels = new Set(Object.values(p.panels).map((x) => x.deviceId));
  const devices = Object.values(p.devices).filter((d) => {
    const symbol = byCode.get(d.catalogCode)?.symbol;
    if (purpose === 'device') return true;
    if (purpose === 'met') return symbol === 'met';
    return purpose === 'bonding' && (symbol === 'bonding' || panels.has(d.id));
  });
  const units = Object.values(p.units).filter((u) =>
    purpose === 'device'
      ? !isEarthingUnit(u.kind)
      : purpose === 'test'
        ? u.kind === 'testJoint'
        : purpose === 'down' && (u.kind === 'testJoint' || u.kind === 'airRod'),
  );
  return [
    ...devices.map((d): [string, string] => [
      `device:${d.id}`,
      [d.label || byCode.get(d.catalogCode)?.name || d.catalogCode, p.floors[d.floorId]?.name].join(
        ' · ',
      ),
    ]),
    ...units.map((u): [string, string] => [
      `unit:${u.id}`,
      [u.name || t(`services.kind.${u.kind}`), p.floors[u.floorId]?.name].join(' · '),
    ]),
  ];
}
const targetOf = (v: string) => {
  const [kind, id] = v.split(':');
  return id ? { kind: kind as 'device' | 'unit', id: id as Id } : null;
};
const spot = (p: Project, target: { kind: 'device' | 'unit'; id: Id }): Point | null => {
  if (target.kind === 'unit') return p.units[target.id] ?? null;
  const d = p.devices[target.id];
  return (d && resolveDevice(p, d)?.pose) ?? null;
};

export function EarthingLeads({
  view,
  jump,
}: {
  view?: LeadView | undefined;
  jump: (at: EarthPoint) => void;
}) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const marks = useFoundationMarks();
  const [own, setOwn] = useState<Id | null>(null);
  const electrode = earthingNetwork(p).edges.some((e) => e.medium === 'electrode');
  const leads = earthLeads(p);
  if (!electrode && !leads.length) return null;
  const selected = view ? view.selected : own;
  const select = view?.onSelect ?? setOwn;
  const chosen = leads.find((x) => x.lead.id === selected);
  return (
    <div className="foundation" data-testid="earth-leads">
      <h4>{t('earthwork.lead.title')}</h4>
      {leads.length > 0 && (
        <p data-testid="earth-leads-summary">
          {t('earthwork.lead.count', {
            n: leads.length,
            open: leads.filter((x) => x.issues.length).length,
          })}
        </p>
      )}
      <ul className="foundation-runs">
        {leads.map((x) => (
          <li key={x.lead.id}>
            <button
              type="button"
              aria-pressed={x.lead.id === selected}
              data-testid="earth-lead"
              onClick={() => select(x.lead.id === selected ? null : x.lead.id)}
            >
              <b>
                {marks.lead(x.lead.id)} · {x.lead.name} ·{' '}
                {t(`earthwork.lead.purposes.${x.lead.purpose}`)}
              </b>
              <small>{facts(x, t).join(' · ')}</small>
            </button>
          </li>
        ))}
      </ul>
      {chosen && <LeadForm key={chosen.lead.id} value={chosen} jump={jump} />}
      {view && electrode && <NewLead view={view} />}
      <Existing />
    </div>
  );
}

function facts(x: EarthLeadInfo, t: TFunction) {
  const { purpose, heightFrom } = x.lead;
  return [
    purpose === 'spare'
      ? t('earthwork.lead.state.spare')
      : x.target?.ok
        ? t('earthwork.lead.state.ok', { v: x.target.label })
        : t('earthwork.lead.state.open'),
    x.sections.length > 0 && t('earthwork.lead.length', { m: fmt(x.mm / 1000, 2) }),
    x.heightMm !== null && t(`earthwork.lead.heightValue.${heightFrom}`, { v: fmt(x.heightMm) }),
    x.dims.length > 0 &&
      t('earthwork.lead.dims', { list: x.dims.map((d) => fmt(d.mm)).join(' a ') }),
  ].filter((v) => v !== false);
}

function LeadForm({ value: x, jump }: { value: EarthLeadInfo; jump: (at: EarthPoint) => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { lead } = x;
  const targets = useTargets(lead.purpose);
  const [kind, setKind] = useState<EarthLeadItemKind>('sleeve');
  const [item, setItem] = useState({ name: '', from: '', length: '' });
  const save = (c: Omit<Parameters<typeof saveEarthLead>[0], 'id'>) =>
    dispatch(saveEarthLead({ id: lead.id, ...c }));
  const goal = lead.target && spot(p, lead.target);
  const net = earthingNetwork(p);
  const startId = net.leads.find((v) => v.id === lead.id)?.startNodeId;
  const start = net.joints.find((v) => v.nodeId === startId);
  const length = toNumber(item.length || 'x');
  const from = toNumber(item.from || '0');
  return (
    <div data-testid="earth-lead-form">
      {x.issues.length > 0 && (
        <ul data-testid="earth-lead-issues">
          {x.issues.map((k) => (
            <li key={k}>{t(`earthwork.lead.issue.${k}`)}</li>
          ))}
        </ul>
      )}
      {x.rebarReview.length > 0 && (
        <ul data-testid="earth-lead-bars">
          {x.rebarReview.map((hit) => (
            <li key={[hit.edgeId, hit.wallId, hit.groupId, hit.row].join('/')}>
              {t('earthwork.lead.barRow', hit)} {!hit.profileKnown && t('earthwork.lead.axisOnly')}
            </li>
          ))}
        </ul>
      )}
      {x.meetsMesh && (
        <p className="hint" data-testid="earth-lead-mesh">
          {t('earthwork.lead.mesh')}
        </p>
      )}
      {start && <ClampDetail key={start.nodeId} joint={start} />}
      <ul>
        {x.sections.map((s) => (
          <li key={s.routeId + s.fromMm}>
            {t('earthwork.lead.section', {
              material: s.material ?? '?',
              finish: s.finish
                ? t(`earthwork.lead.kinds.${s.finish}`)
                : t('earthwork.lead.finishUnset'),
              m: fmt(s.mm / 1000, 3),
            })}
          </li>
        ))}
      </ul>
      <div className="heat-fields">
        <TextField
          label={t('earthwork.lead.name')}
          value={lead.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        <SelectField
          label={t('earthwork.lead.purpose')}
          value={lead.purpose}
          testId="earth-lead-purpose"
          options={EARTH_LEAD_PURPOSES.map((k) => [k, t(`earthwork.lead.purposes.${k}`)])}
          onChange={(v) => save({ purpose: v as EarthLeadPurpose, target: null })}
        />
        {lead.purpose !== 'spare' && (
          <SelectField
            label={t('earthwork.lead.target')}
            value={lead.target && goal ? `${lead.target.kind}:${lead.target.id}` : ''}
            testId="earth-lead-target"
            options={[['', t('earthwork.lead.noTarget')], ...targets]}
            onChange={(v) => save({ target: targetOf(v) })}
          />
        )}
        <SelectField
          label={t('earthwork.lead.heightFrom')}
          value={lead.heightFrom}
          options={(['floor', 'ground'] as const).map((k) => [k, t(`earthwork.lead.from.${k}`)])}
          onChange={(v) => save({ heightFrom: v as 'floor' | 'ground' })}
        />
        {x.sections.map((s) => (
          <SelectField
            key={s.routeId}
            label={t('earthwork.lead.finish', { label: s.label, material: s.material ?? '?' })}
            value={s.finish ?? ''}
            testId="earth-lead-finish"
            options={[
              ['', t('earthwork.lead.finishUnset')],
              ...EARTH_FINISHES.map((k): [string, string] => [k, t(`earthwork.lead.kinds.${k}`)]),
            ]}
            onChange={(v) => {
              const finish = { ...lead.finish };
              if (v) finish[s.routeId] = v as 'bare' | 'insulated';
              else delete finish[s.routeId];
              save({ finish });
            }}
          />
        ))}
        <NumberField
          label={t('earthwork.lead.startExtra')}
          min={0}
          value={lead.startExtraMm}
          onCommit={(startExtraMm) => save({ startExtraMm })}
        />
        <NumberField
          label={t('earthwork.lead.endExtra')}
          min={0}
          value={lead.endExtraMm}
          testId="earth-lead-extra"
          onCommit={(endExtraMm) => save({ endExtraMm })}
        />
        <OptionalNumberField
          label={t('earthwork.lead.strip')}
          min={0}
          value={lead.stripMm}
          placeholder={t('foundation.unset')}
          onCommit={(stripMm) => save({ stripMm })}
        />
        <TextField
          label={t('earthwork.lead.note')}
          value={lead.note}
          onCommit={(v) => save({ note: v.trim() })}
        />
      </div>
      <label className="foundation-check">
        <input
          type="checkbox"
          checked={lead.extraIncluded}
          onChange={(e) => save({ extraIncluded: e.target.checked })}
        />
        {t('earthwork.lead.included')}
      </label>
      <h5>{t('earthwork.lead.items')}</h5>
      <ul data-testid="earth-lead-items">
        {lead.items.map((v) => (
          <li key={v.id}>
            {[
              t(`earthwork.lead.item.${v.kind}`),
              v.name,
              v.lengthMm === null
                ? `${v.count} ks`
                : t('earthwork.lead.itemAt', { from: fmt(v.fromMm), length: fmt(v.lengthMm) }),
            ]
              .filter(Boolean)
              .join(' · ')}{' '}
            <Action small onClick={() => save({ items: lead.items.filter((k) => k !== v) })}>
              {t('earthwork.lead.itemRemove')}
            </Action>
          </li>
        ))}
      </ul>
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          save({
            items: [
              ...lead.items,
              {
                kind,
                name: item.name.trim(),
                ...(long(kind) && { fromMm: from, lengthMm: length }),
              },
            ],
          });
          setItem({ name: '', from: '', length: '' });
        }}
      >
        <SelectField
          label={t('earthwork.lead.items')}
          value={kind}
          testId="earth-lead-item-kind"
          options={EARTH_LEAD_ITEMS.map((k) => [k, t(`earthwork.lead.item.${k}`)])}
          onChange={(v) => setKind(v as EarthLeadItemKind)}
        />
        {(['name', ...(long(kind) ? (['from', 'length'] as const) : [])] as const).map((k) => (
          <label key={k}>
            {t(
              k === 'name'
                ? 'earthwork.lead.itemName'
                : k === 'from'
                  ? 'earthwork.lead.itemFrom'
                  : 'earthwork.lead.itemLength',
            )}
            <input
              value={item[k]}
              {...(k !== 'name' && { inputMode: 'decimal' as const })}
              data-testid={`earth-lead-item-${k}`}
              onChange={(e) => setItem({ ...item, [k]: e.target.value })}
            />
          </label>
        ))}
        <button
          disabled={!item.name.trim() || (long(kind) && !(length > 0 && from >= 0))}
          data-testid="earth-lead-item-add"
        >
          {t('earthwork.lead.itemAdd')}
        </button>
      </form>
      <div className="foundation-picks">
        {x.end && (
          <Action small onClick={() => jump(x.end!)}>
            {t('earthwork.lead.show')}
          </Action>
        )}
        {x.issues.includes('targetFar') && goal && (
          <Action
            small
            data-testid="earth-lead-pull"
            onClick={() => dispatch(moveRouteNode({ id: lead.endNodeId, x: goal.x, y: goal.y }))}
          >
            {t('earthwork.lead.pull')}
          </Action>
        )}
        <Action
          small
          kind="danger"
          data-testid="earth-lead-remove"
          onClick={() => dispatch(removeEarthLead({ id: lead.id }))}
        >
          {t('earthwork.lead.remove')}
        </Action>
      </div>
    </div>
  );
}

/** Zadání zůstává i po přidání, další vývod stejného typu stačí kliknout. */
function NewLead({ view }: { view: LeadView }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [purpose, setPurpose] = useState<EarthLeadPurpose>('met');
  const [target, setTarget] = useState('');
  const [heightFrom, setFrom] = useState<'floor' | 'ground'>('floor');
  const [kind, setKind] = useState<'bare' | 'insulated' | 'both'>('bare');
  const [d, set] = useState({ height: '', change: '', bare: '', insulated: '' });
  const [far, setFar] = useState(false);
  const targets = useTargets(purpose);
  const net = earthingNetwork(p);
  const ground = p.foundation?.groundMm ?? null;
  const end = toNumber(d.height || 'x');
  const change = kind === 'both' ? toNumber(d.change || 'x') : 0;
  const ready =
    Number.isFinite(end) &&
    Number.isFinite(change) &&
    (heightFrom === 'floor' || ground !== null) &&
    (kind === 'insulated' || !!d.bare.trim()) &&
    (kind === 'bare' || !!d.insulated.trim());
  const place = (at: Point) => {
    let best: { edgeId: Id; mm: number; floorId: Id } | null = null;
    for (const e of net.edges) {
      if (e.medium !== 'electrode') continue;
      const edge = p.routeEdges[e.id]!;
      const [a, b] = [p.routeNodes[edge.a]!, p.routeNodes[edge.b]!];
      const { point } = projectOnSegment(at, a, b);
      const mm = Math.hypot(point.x - at.x, point.y - at.y);
      if (!best || mm < best.mm) best = { edgeId: e.id, mm, floorId: a.floorId };
    }
    setFar(!best || best.mm > 1000);
    if (!best || best.mm > 1000) return;
    const base = heightFrom === 'ground' ? ground! - p.floors[best.floorId]!.elevationMm : 0;
    const wire = (k: 'bare' | 'insulated', toZMm: number | null) => ({
      material: d[k].trim(),
      finish: k,
      toZMm,
    });
    dispatch(
      addEarthLead({
        edgeId: best.edgeId,
        x: at.x,
        y: at.y,
        endZMm: base + end,
        purpose,
        heightFrom,
        target: purpose === 'spare' ? null : targetOf(target),
        parts:
          kind === 'both'
            ? [wire('bare', base + change), wire('insulated', null)]
            : [wire(kind, null)],
      }),
    );
  };
  const field = (k: keyof typeof d, label: string, number = false) => (
    <label>
      {label}
      <input
        value={d[k]}
        {...(number && { inputMode: 'decimal' as const })}
        data-testid={`earth-lead-new-${k}`}
        onChange={(e) => set({ ...d, [k]: e.target.value })}
      />
    </label>
  );
  return (
    <Disclosure reveal={false} testId="earth-lead-new" summary={t('earthwork.lead.add')}>
      <div className="heat-fields">
        <SelectField
          label={t('earthwork.lead.purpose')}
          value={purpose}
          testId="earth-lead-new-purpose"
          options={EARTH_LEAD_PURPOSES.map((k) => [k, t(`earthwork.lead.purposes.${k}`)])}
          onChange={(v) => {
            setPurpose(v as EarthLeadPurpose);
            setTarget('');
          }}
        />
        {purpose !== 'spare' && (
          <SelectField
            label={t('earthwork.lead.target')}
            value={target}
            testId="earth-lead-new-target"
            options={[['', t('earthwork.lead.freeEnd')], ...targets]}
            onChange={setTarget}
          />
        )}
        <SelectField
          label={t('earthwork.lead.heightFrom')}
          value={heightFrom}
          options={(['floor', 'ground'] as const).map((k) => [k, t(`earthwork.lead.from.${k}`)])}
          onChange={(v) => setFrom(v as 'floor' | 'ground')}
        />
        {field('height', t('earthwork.lead.height'), true)}
        <SelectField
          label={t('earthwork.lead.kind')}
          value={kind}
          testId="earth-lead-new-kind"
          options={(['bare', 'insulated', 'both'] as const).map((k) => [
            k,
            t(`earthwork.lead.kinds.${k}`),
          ])}
          onChange={(v) => setKind(v as typeof kind)}
        />
        {kind !== 'insulated' && field('bare', t('earthwork.lead.bare'))}
        {kind !== 'bare' && field('insulated', t('earthwork.lead.insulated'))}
        {kind === 'both' && field('change', t('earthwork.lead.change'), true)}
      </div>
      {heightFrom === 'ground' && ground === null && (
        <p role="alert">{t('earthwork.lead.issue.ground')}</p>
      )}
      {far && <p role="alert">{t('earthwork.lead.far')}</p>}
      <div className="foundation-picks">
        <button
          type="button"
          className="primary"
          disabled={!ready}
          aria-pressed={view.picking}
          data-testid="earth-lead-pick"
          onClick={() => view.pick(view.picking ? null : place)}
        >
          {t(view.picking ? 'earthwork.lead.picking' : 'earthwork.lead.pick')}
        </button>
      </div>
    </Disclosure>
  );
}

/** Popis konce, který už je nakreslený v Elektru. */
function Existing() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const ends = freeLeadEnds(p);
  const [picked, setPicked] = useState('');
  const id = ends.find((x) => x.nodeId === picked)?.nodeId ?? ends[0]?.nodeId;
  if (!id) return null;
  return (
    <Disclosure
      reveal={false}
      testId="earth-lead-existing"
      summary={`${t('earthwork.lead.existing')}: ${ends.length}`}
    >
      <p className="hint">{t('earthwork.lead.existingHint')}</p>
      <div className="heat-fields">
        <SelectField
          label={t('earthwork.lead.existing')}
          value={id}
          options={ends.map((x) => [
            x.nodeId,
            `${x.label} · X ${fmt(x.at.x)}, Y ${fmt(x.at.y)}, ${fmt(x.at.zMm)} mm`,
          ])}
          onChange={setPicked}
        />
        <button
          type="button"
          data-testid="earth-lead-describe"
          onClick={() => dispatch(saveEarthLead({ endNodeId: id }))}
        >
          {t('earthwork.lead.describe')}
        </button>
      </div>
    </Disclosure>
  );
}
