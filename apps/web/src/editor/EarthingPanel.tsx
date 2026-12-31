import type { EarthingSettings, Id, PipeMedium, UnitKind } from '@ed/core';
import { MEDIA_OF } from '@ed/core';
import { type EarthingIssue, earthingReport, spaceCheck } from '@ed/electrical';
import { earthingQuantities, setEarthing } from '@ed/services';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { catalogGroupOf } from '../catalog-groups';
import { quantityName } from '../serviceText';
import { useProjectStore } from '../store';
import { EarthingCut } from './EarthingCut';
import type { EarthCutDrawing } from './EarthingCutMap';
import { EarthingJoints } from './EarthingJoints';
import { EarthingLeads, type LeadView } from './EarthingLeads';
import { OptionalNumberField, SelectField, TextField } from './fields';
import './services.css';

const fmt = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });
const UNITS: readonly UnitKind[] = ['airRod', 'earthRod', 'testJoint'];
const DEVICES = ['GEN-MET', 'GEN-POSP'] as const;
const NUMBERS = ['minDowns', 'maxSpacingM', 'maxOhm', 'measuredOhm'] as const;
const TEXTS = ['lpsSource', 'limitsSource', 'measuredBy'] as const;

/** Uzemnění, hromosvod a pospojování: podklady, spojitost, svody, SPD, prostupy a soupis. */
export function EarthingPanel({
  onDraw,
  joint = null,
  onJoint,
  onCut,
  leads,
}: {
  onDraw: () => void;
  /** Spoj zvýrazněný v nákresu základů. */
  joint?: Id | null;
  onJoint?: (nodeId: Id | null) => void;
  onCut?: (v: EarthCutDrawing | null) => void;
  leads?: LeadView;
}) {
  const { t } = useTranslation();
  const { byCode } = useCatalog();
  const store = useProjectStore();
  const p = store.project;
  const set = p.earthing ?? {};
  const { report, quantities, passages } = useMemo(
    () => ({
      report: earthingReport(p, (code) => byCode.get(code) ?? null),
      quantities: earthingQuantities(p),
      passages: spaceCheck(p, []).items.filter(
        (x) =>
          x.kind !== 'crossing' && x.routeIds.some((id) => p.routes[id]?.discipline === 'earthing'),
      ),
    }),
    [p, byCode],
  );
  const save = (change: Partial<EarthingSettings>) => {
    const next = Object.fromEntries(
      Object.entries({ ...set, ...change }).filter(([, v]) => v !== undefined && v !== ''),
    );
    store.dispatch(setEarthing({ earthing: Object.keys(next).length ? next : null }));
  };
  const jump = (at: { floorId: Id; x: number; y: number }, x: Partial<EarthingIssue> = {}) => {
    store.setMainView('plan');
    store.setFloor(at.floorId);
    store.setTool('select');
    store.updateSettings({ showRoutes: true });
    if (x.unitId) store.select({ kind: 'unit', id: x.unitId });
    else if (x.deviceId) store.select({ kind: 'device', id: x.deviceId });
    else if (x.edgeId) store.select({ kind: 'routeEdge', id: x.edgeId });
    store.requestFocus([{ x: at.x, y: at.y }]);
  };
  const plan = () => {
    onDraw();
    store.updateSettings({ showRoutes: true });
  };
  const drawWire = (medium: PipeMedium) => {
    plan();
    const old = store.settings.routePipe;
    store.updateSettings({
      routeTargetId: null,
      routePipe: {
        discipline: 'earthing',
        medium,
        material: old?.medium === medium ? (old.material ?? null) : null,
      },
    });
    store.setTool('route');
  };
  const placeUnit = (unitKind: UnitKind) => {
    plan();
    store.updateSettings({ unitKind });
    store.setTool('service');
  };
  const placeDevice = (code: string) => {
    plan();
    const item = byCode.get(code);
    // vkládaný prvek musí být vidět
    store.updateSettings({
      deviceCode: code,
      hiddenGroups: store.settings.hiddenGroups.filter((g) => !item || g !== catalogGroupOf(item)),
    });
    store.setTool('device');
    useProjectStore.setState({ placementTool: 'device' });
  };
  const values = (x: EarthingIssue) => {
    if (x.value === undefined) return '';
    const unit = x.code === 'spacingOver' ? ' m' : x.code === 'ohmOver' ? ' Ω' : '';
    return `: ${fmt(x.value)}${unit} (${t('earthing.limit')} ${fmt(x.limit!)}${unit})`;
  };
  const about = (x: EarthingIssue) =>
    [
      x.at && p.floors[x.at.floorId]?.name,
      x.routeId ? p.routes[x.routeId]?.label : x.edgeId && label(x.edgeId),
      x.unitId && (p.units[x.unitId]!.name || t(`services.kind.${p.units[x.unitId]!.kind}`)),
      x.deviceId &&
        (p.devices[x.deviceId]?.label || byCode.get(p.devices[x.deviceId]!.catalogCode)?.name),
      x.panelId && p.panels[x.panelId]?.label,
    ]
      .filter(Boolean)
      .join(' · ');
  const label = (edgeId: Id) => p.routes[p.routeEdges[edgeId]!.routeId]!.label;
  const yes = (v: boolean) => t(v ? 'earthing.yes' : 'earthing.no');
  const nodeAt = (edgeId: Id) => p.routeNodes[p.routeEdges[edgeId]!.a]!;
  return (
    <section className="services" aria-label={t('earthing.title')}>
      <p className="hint">{t('earthing.scope')}</p>
      <h4>{t('earthing.draw')}</h4>
      <div className="energy-buttons">
        {MEDIA_OF.earthing.map((m) => (
          <button key={m} onClick={() => drawWire(m)} data-testid={`earthing-draw-${m}`}>
            {t(`services.medium.${m}`)}
          </button>
        ))}
        {UNITS.map((k) => (
          <button key={k} onClick={() => placeUnit(k)} data-testid={`earthing-place-${k}`}>
            {t(`services.kind.${k}`)}
          </button>
        ))}
        {DEVICES.map((code) => (
          <button key={code} onClick={() => placeDevice(code)} data-testid={`earthing-${code}`}>
            {t(`earthing.device.${code}`)}
          </button>
        ))}
      </div>

      {report.clamps.planned > 0 && (
        <p data-testid="earthing-clamps">{t('earthing.clampSummary', report.clamps)}</p>
      )}
      <EarthingJoints joint={joint} onJoint={onJoint} jump={jump} />
      <EarthingLeads view={leads} jump={jump} />
      <EarthingCut jump={jump} onDraw={onCut} />

      <h4>{t('earthing.inputs')}</h4>
      <div className="heat-fields">
        <SelectField
          label={t('earthing.field.lps')}
          value={set.lps === undefined ? '' : set.lps ? 'yes' : 'no'}
          testId="earthing-lps"
          options={[
            ['', t('earthing.undecided')],
            ['yes', t('earthing.yes')],
            ['no', t('earthing.no')],
          ]}
          onChange={(v) => save({ lps: v === '' ? undefined : v === 'yes' })}
        />
        {NUMBERS.map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`earthing.field.${k}`)}
            value={set[k] ?? null}
            testId={`earthing-${k}`}
            onCommit={(v) => save({ [k]: v ?? undefined })}
          />
        ))}
        {TEXTS.map((k) => (
          <TextField
            key={k}
            label={t(`earthing.field.${k}`)}
            value={set[k] ?? ''}
            testId={`earthing-${k}`}
            onCommit={(v) => save({ [k]: v.trim() || undefined })}
          />
        ))}
      </div>
      {report.gaps.length > 0 && (
        <>
          <h4>{t('earthing.gaps')}</h4>
          <ul data-testid="earthing-gaps">
            {report.gaps.map((g) => (
              <li key={g}>{t(`earthing.gap.${g}`)}</li>
            ))}
          </ul>
        </>
      )}

      <h4>{t('services.issues', { n: report.issues.length })}</h4>
      {report.issues.length ? (
        <ul data-testid="earthing-issues">
          {report.issues.map((x, i) => (
            <li key={i} data-testid={`earthing-issue-${x.code}`}>
              <span>
                <strong>{t(`earthing.issue.${x.code}`)}</strong>
                {values(x)} {about(x) && `· ${about(x)}`}
              </span>
              {x.at && (
                <button onClick={() => jump(x.at!, x)} data-testid="earthing-jump">
                  {t('space.jump')}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t('earthing.noIssues')}</p>
      )}

      {report.downs.length > 0 && (
        <>
          <h4>{t('earthing.downs')}</h4>
          <table data-testid="earthing-downs">
            <thead>
              <tr>
                {(['down', 'length', 'air', 'earth', 'joint', 'next'] as const).map((k) => (
                  <th key={k}>{t(`earthing.column.${k}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.downs.map((d) => (
                <tr key={d.edgeId}>
                  <td>
                    <button
                      className="linklike"
                      onClick={() => jump(nodeAt(d.edgeId), { edgeId: d.edgeId })}
                    >
                      {d.labels.join(', ')}
                    </button>
                  </td>
                  <td>{fmt(d.lengthM)}</td>
                  <td>{yes(d.air)}</td>
                  <td>{yes(d.earth)}</td>
                  <td>{yes(d.joint)}</td>
                  <td>{d.nextM === null ? '—' : fmt(d.nextM)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {report.panels.length > 0 && (
        <>
          <h4>{t('earthing.panels')}</h4>
          <ul data-testid="earthing-panels">
            {report.panels.map((x) => (
              <li key={x.panelId}>
                {t('earthing.panel', {
                  name: x.label,
                  state: t(x.connected ? 'earthing.connected' : 'earthing.notConnected'),
                  spd: x.spdTypes.length
                    ? x.spdTypes.map((s) => s ?? t('earthing.spdUnknown')).join(', ')
                    : t('earthing.spdNone'),
                })}
              </li>
            ))}
          </ul>
        </>
      )}

      {passages.length > 0 && (
        <>
          <h4>{t('earthing.passages')}</h4>
          <ul data-testid="earthing-passages">
            {passages.map((x) => (
              <li key={x.key}>
                <span>
                  {t(`space.item.${x.kind}`)} · {t(`space.state.${x.state}`)} ·{' '}
                  {p.floors[x.floorId]?.name}
                </span>
                <button onClick={() => jump(x)}>{t('space.jump')}</button>
              </li>
            ))}
          </ul>
        </>
      )}

      {quantities.length > 0 && (
        <>
          <h4>{t('services.quantities')}</h4>
          <table data-testid="earthing-quantities">
            <tbody>
              {quantities.map((q) => (
                <tr key={q.key}>
                  <td>{quantityName(q, t)}</td>
                  <td>
                    {fmt(q.qty)} {q.item === 'pipe' ? 'm' : 'ks'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
