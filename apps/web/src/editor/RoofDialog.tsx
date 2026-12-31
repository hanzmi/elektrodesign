import {
  type Id,
  ROOF_EDGES,
  ROOF_KINDS,
  type Roof,
  type RoofKind,
  removeRoof,
  saveRoof,
} from '@ed/core';
import { roofLines } from '@ed/electrical';
import {
  type RoofFace,
  type RoofTakeoff,
  type Vec2,
  distance,
  floorTopMm,
  roofSites,
  roofTakeoff,
  signedArea,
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
import { EditTable } from './EditTable';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import './services.css';
import './foundation.css';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Kam na výkresu míří strana půdorysu. */
function sideName(outline: readonly Vec2[], i: number) {
  const [a, b] = [outline[i]!, outline[(i + 1) % outline.length]!];
  const turn = signedArea(outline) > 0 ? 1 : -1;
  const [x, y] = [turn * (b.y - a.y), -turn * (b.x - a.x)];
  const key = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'bottom' : 'top';
  return { key, lengthMm: distance(a, b) };
}

/** Střecha z částí nad obrysem stěn: tvar, skladba, krov a výkaz. */
export function RoofDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { roofs, issues, faces } = roofTakeoff(p);
  const byId = new Map(roofs.map((r) => [r.roof.id, r]));
  const lines = useMemo(() => roofLines(p), [p]);
  const list = p.roofs ?? [];
  return (
    <Window className="services foundation" label={t('roof.title')} kind="live" onClose={onClose}>
      <WindowHead>
        <Action
          small
          reason={faces.length ? undefined : t('roof.nothing')}
          onClick={() => {
            const roof = roofs[0]!.roof;
            onClose();
            useNavStore.setState({ model3: { floorId: roof.floorId, focus: roof.id } });
          }}
        >
          {t('foundation.show3d')}
        </Action>
      </WindowHead>
      <p className="hint">{t('roof.hint')}</p>
      {issues.length > 0 && (
        <ul data-testid="roof-issues">
          {issues.map((x) => (
            <li key={x.code + x.roofId}>
              {t(`roof.issue.${x.code}`, { name: list.find((r) => r.id === x.roofId)?.name })}
            </li>
          ))}
        </ul>
      )}
      {list.map((r) => (
        <RoofPart
          key={r.id}
          roof={r}
          takeoff={byId.get(r.id) ?? null}
          faces={faces.filter((f) => f.roofId === r.id)}
        />
      ))}
      <h4>{t('roof.add')}</h4>
      <NewRoof key={list.length} />
      <h4>{t('roof.materials')}</h4>
      {!lines.length ? (
        <p>{t('roof.noMaterials')}</p>
      ) : (
        <>
          <table className="ui-table" data-testid="roof-materials">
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
      <p className="hint">{t('roof.note')}</p>
    </Window>
  );
}

/** Půdorysy, nad které jde část dát, s rozměry. */
function useSites(floorId: Id | undefined) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  return useMemo(() => {
    const sites = floorId ? roofSites(p, floorId) : [];
    return sites.map((s) => ({
      ...s,
      label: t(s.whole ? 'roof.siteWhole' : 'roof.siteRect', {
        w: fmt(s.widthMm / 1000),
        d: fmt(s.depthMm / 1000),
      }),
    }));
  }, [p, floorId, t]);
}

function NewRoof() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const floors = [...p.floorOrder]
    .flatMap((id) => p.floors[id] ?? [])
    .sort((a, b) => b.elevationMm - a.elevationMm);
  const [d, set] = useState({
    floorId: floors[0]?.id,
    site: 0,
    kind: 'gable' as RoofKind,
    pitch: '',
    name: '',
  });
  const sites = useSites(d.floorId);
  const site = sites[d.site] ?? sites[0];
  const pitch = toNumber(d.pitch || 'x');
  const flat = d.kind === 'flat';
  const ready = !!site && !!d.name.trim() && (flat || (pitch > 0 && pitch <= 80));
  if (!floors.length) return <p>{t('roof.noOutline')}</p>;
  return (
    <form
      className="heat-fields"
      data-testid="roof-new"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        // okap podél delší strany, u obdélníku to bývá směr hřebene
        const sides = site.outline.map((_, i) => sideName(site.outline, i).lengthMm);
        dispatch(
          saveRoof({
            name: d.name.trim(),
            floorId: d.floorId!,
            outline: site.outline,
            kind: d.kind,
            eaveSide: sides.indexOf(Math.max(...sides)),
            pitchDeg: flat ? null : pitch,
          }),
        );
      }}
    >
      <label>
        {t('foundation.field.name')}
        <input
          value={d.name}
          placeholder={t('roof.namePlaceholder')}
          data-testid="roof-new-name"
          onChange={(e) => set({ ...d, name: e.target.value })}
        />
      </label>
      <SelectField
        label={t('roof.field.floor')}
        value={d.floorId ?? ''}
        options={floors.map((f) => [f.id, f.name])}
        testId="roof-new-floor"
        onChange={(v) => set({ ...d, floorId: v as Id, site: 0 })}
      />
      {sites.length > 0 ? (
        <SelectField
          label={t('roof.field.site')}
          value={String(sites[d.site] ? d.site : 0)}
          options={sites.map((s, i) => [String(i), s.label])}
          testId="roof-new-site"
          onChange={(v) => set({ ...d, site: Number(v) })}
        />
      ) : (
        <p>{t(p.roofs?.length ? 'roof.allCovered' : 'roof.noOutline')}</p>
      )}
      <SelectField
        label={t('roof.field.kind')}
        value={d.kind}
        options={ROOF_KINDS.map((k) => [k, t(`roof.kind.${k}`)])}
        testId="roof-new-kind"
        onChange={(v) => set({ ...d, kind: v as RoofKind })}
      />
      {!flat && (
        <label>
          {t('roof.field.pitchDeg')}
          <input
            inputMode="decimal"
            value={d.pitch}
            data-testid="roof-new-pitch"
            onChange={(e) => set({ ...d, pitch: e.target.value })}
          />
        </label>
      )}
      <button disabled={!ready} data-testid="roof-add">
        {t('roof.addPart')}
      </button>
    </form>
  );
}

function RoofPart({
  roof,
  takeoff: x,
  faces,
}: {
  roof: Roof;
  takeoff: RoofTakeoff | null;
  faces: RoofFace[];
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const save = (c: Partial<Omit<Roof, 'id'>>) => dispatch(saveRoof({ id: roof.id, ...c }));
  const sites = useSites(roof.floorId);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const rafter = ['widthMm', 'heightMm', 'spacingMm'].map((k) => toNumber(draft[k]?.trim() || 'x'));
  const setEdge = (k: (typeof ROOF_EDGES)[number], v: string) => {
    const edges = { ...roof.edges, [k]: v.trim() };
    if (!v.trim()) delete edges[k];
    save({ edges });
  };
  const text = (k: 'name', label: string) => ({ key: k, label, text: true as const });
  const size = {
    w: { key: 'widthMm' as const, label: t('foundation.field.widthMm') },
    h: { key: 'heightMm' as const, label: t('foundation.field.heightMm') },
    count: { key: 'count' as const, label: t('roof.field.count') },
  };
  return (
    <fieldset data-testid="roof-part">
      <legend>{roof.name}</legend>
      <div className="roof-head">
        <div className="heat-fields">
          <TextField
            label={t('foundation.field.name')}
            value={roof.name}
            onCommit={(v) => v.trim() && save({ name: v.trim() })}
          />
          <SelectField
            label={t('roof.field.kind')}
            value={roof.kind}
            options={ROOF_KINDS.map((k) => [k, t(`roof.kind.${k}`)])}
            testId="roof-kind"
            onChange={(v) => save({ kind: v as RoofKind })}
          />
          {roof.kind !== 'flat' && (
            <OptionalNumberField
              label={t('roof.field.pitchDeg')}
              min={0.1}
              max={80}
              value={roof.pitchDeg}
              testId="roof-pitch"
              onCommit={(pitchDeg) => save({ pitchDeg })}
            />
          )}
          {(roof.kind === 'shed' || roof.kind === 'gable') && (
            <SelectField
              label={t('roof.field.eaveSide')}
              value={String(roof.eaveSide)}
              options={roof.outline.map((_, i) => {
                const { key, lengthMm } = sideName(roof.outline, i);
                return [String(i), `${t(`roof.side.${key}`)} · ${fmt(lengthMm / 1000)} m`];
              })}
              testId="roof-side"
              onChange={(v) => save({ eaveSide: Number(v) })}
            />
          )}
          <NumberField
            label={t(roof.kind === 'flat' ? 'roof.field.edgeMm' : 'roof.field.eaveMm')}
            min={0}
            value={roof.eaveMm}
            testId="roof-eave"
            onCommit={(eaveMm) => save({ eaveMm })}
          />
          {(roof.kind === 'shed' || roof.kind === 'gable') && (
            <NumberField
              label={t('roof.field.vergeMm')}
              min={0}
              value={roof.vergeMm}
              testId="roof-verge"
              onCommit={(vergeMm) => save({ vergeMm })}
            />
          )}
          <OptionalNumberField
            label={t('roof.field.baseMm')}
            min={-50000}
            value={roof.baseMm}
            placeholder={
              p.floors[roof.floorId] ? fmt(floorTopMm(p, roof.floorId)) : t('foundation.unset')
            }
            testId="roof-base"
            onCommit={(baseMm) => save({ baseMm })}
          />
          {sites.length > 0 && (
            <SelectField
              label={t('roof.field.move')}
              value=""
              options={[
                ['', t('roof.keepSite')],
                ...sites.map((s, i): [string, string] => [String(i), s.label]),
              ]}
              testId="roof-site"
              onChange={(v) => v && save({ outline: sites[Number(v)]!.outline })}
            />
          )}
        </div>
        <Preview roof={roof} faces={faces} />
      </div>
      {x && (
        <p data-testid="roof-result">
          {[
            t('roof.result.area', { v: fmt(x.areaM2) }),
            t('roof.result.top', { v: fmt(x.topMm / 1000, 3) }),
            ...ROOF_EDGES.flatMap((k) =>
              x.edges[k] > 0.005
                ? [`${t(`roof.edge.${k}`)} ${fmt(x.edges[k])} ${k === 'gable' ? 'm²' : 'm'}`]
                : [],
            ),
            x.rafters &&
              t('roof.result.rafters', { n: x.rafters.count, v: fmt(x.rafters.lengthM) }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      <details>
        <summary data-testid="roof-layers-open">
          {t('roof.layers', { n: roof.layers.length })}
        </summary>
        <EditTable<Roof['layers'][number]>
          testId="roof-layers"
          columns={[
            text('name', t('foundation.field.layer')),
            { key: 'thicknessMm', label: t('foundation.field.thicknessMm') },
          ]}
          rows={roof.layers}
          addLabel={t('foundation.addLayer')}
          onChange={(layers) => save({ layers })}
        />
      </details>
      <details>
        <summary data-testid="roof-wood-open">
          {t('roof.wood', { n: roof.timbers.length + (roof.rafters ? 1 : 0) })}
        </summary>
        <h5>{t('roof.rafters')}</h5>
        {roof.rafters ? (
          <div className="heat-fields">
            {(['widthMm', 'heightMm', 'spacingMm'] as const).map((k) => (
              <NumberField
                key={k}
                label={t(`roof.rafter.${k}`)}
                min={1}
                value={roof.rafters![k]}
                onCommit={(v) => save({ rafters: { ...roof.rafters!, [k]: v } })}
              />
            ))}
            <Action small onClick={() => save({ rafters: null })}>
              {t('roof.noRafters')}
            </Action>
          </div>
        ) : (
          <form
            className="heat-fields"
            onSubmit={(e) => {
              e.preventDefault();
              const [widthMm, heightMm, spacingMm] = rafter as [number, number, number];
              save({ rafters: { widthMm, heightMm, spacingMm } });
              setDraft({});
            }}
          >
            {(['widthMm', 'heightMm', 'spacingMm'] as const).map((k) => (
              <label key={k}>
                {t(`roof.rafter.${k}`)}
                <input
                  inputMode="decimal"
                  value={draft[k] ?? ''}
                  data-testid={`rafter-${k}`}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                />
              </label>
            ))}
            <button disabled={!rafter.every((v) => v > 0)} data-testid="rafter-add">
              {t('roof.addRafters')}
            </button>
          </form>
        )}
        <h5>{t('roof.timbers')}</h5>
        <EditTable<Roof['timbers'][number]>
          testId="roof-timbers"
          columns={[
            text('name', t('roof.field.timber')),
            size.w,
            size.h,
            { key: 'lengthMm', label: t('roof.field.lengthMm') },
            size.count,
          ]}
          rows={roof.timbers}
          addLabel={t('roof.addTimber')}
          onChange={(timbers) => save({ timbers })}
        />
      </details>
      <details>
        <summary>{t('roof.windows', { n: roof.windows.length })}</summary>
        <EditTable<Roof['windows'][number]>
          testId="roof-windows"
          columns={[text('name', t('roof.field.window')), size.w, size.h, size.count]}
          rows={roof.windows}
          addLabel={t('roof.addWindow')}
          onChange={(windows) => save({ windows })}
        />
      </details>
      <details>
        <summary data-testid="roof-edges-open">
          {t('roof.edgesTitle', { n: Object.keys(roof.edges).length })}
        </summary>
        <p className="hint">{t('roof.edgesHint')}</p>
        <div className="heat-fields">
          {ROOF_EDGES.map((k) => (
            <TextField
              key={k}
              label={t(`roof.edge.${k}`)}
              value={roof.edges[k] ?? ''}
              placeholder={t(`roof.edgePlaceholder.${k}`)}
              testId={`roof-edge-${k}`}
              onCommit={(v) => setEdge(k, v)}
            />
          ))}
        </div>
      </details>
      <Action kind="danger" small onClick={() => dispatch(removeRoof({ id: roof.id }))}>
        {t('roof.remove')}
      </Action>
    </fieldset>
  );
}

/** Půdorys části s rovinami a šipkami po spádu. */
function Preview({ roof, faces }: { roof: Roof; faces: RoofFace[] }) {
  const { t } = useTranslation();
  const points = [...roof.outline, ...faces.flatMap((f) => f.polygon)];
  const [xs, ys] = [points.map((q) => q.x), points.map((q) => q.y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y];
  const r = Math.max(w, h) / 100;
  const path = (o: readonly Vec2[]) => o.map((q) => `${q.x},${q.y}`).join(' ');
  return (
    <svg
      className="roof-preview"
      role="img"
      aria-label={t('roof.preview')}
      viewBox={`${x - 2 * r} ${y - 2 * r} ${w + 4 * r} ${h + 4 * r}`}
    >
      {faces.map((f) => {
        const grade = Math.hypot(f.plane.gx, f.plane.gy);
        const n = f.polygon.length;
        const c = {
          x: f.polygon.reduce((s, q) => s + q.x, 0) / n,
          y: f.polygon.reduce((s, q) => s + q.y, 0) / n,
        };
        const d = grade ? { x: -f.plane.gx / grade, y: -f.plane.gy / grade } : null;
        const at = (s: number, side: number) =>
          d && `${c.x + d.x * s * r - d.y * side * r},${c.y + d.y * s * r + d.x * side * r}`;
        return (
          <g key={f.id}>
            <polygon points={path(f.polygon)} fill="#f0d9cd" stroke="#8a5a43" strokeWidth={r / 2} />
            {d && (
              <polyline
                points={[at(-6, 0), at(6, 0), at(3, 2), at(6, 0), at(3, -2)].join(' ')}
                fill="none"
                stroke="#6d4633"
                strokeWidth={r / 2}
              />
            )}
          </g>
        );
      })}
      <polygon
        points={path(roof.outline)}
        fill="none"
        stroke="#4b5f73"
        strokeWidth={r / 2}
        strokeDasharray={`${2 * r} ${r}`}
      />
    </svg>
  );
}
