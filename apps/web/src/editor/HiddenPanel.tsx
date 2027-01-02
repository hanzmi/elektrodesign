import type { Id, Project } from '@ed/core';
import {
  HIDDEN_LAYERS,
  HIDDEN_PRESETS,
  type HiddenLines,
  type HiddenPart,
  type HiddenPreset,
  hiddenBranch,
} from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { NumberInput } from '../ui/number-field';
import { FINISHED, type HiddenView, useVisualState } from './visual-state';

export const LAYER_COLORS: Record<(typeof HIDDEN_LAYERS)[number], string> = {
  sewage: '#8a5a2b',
  radon: '#b04ac0',
  water: '#1f78d1',
  heating: '#d1452b',
  ventilation: '#4fa3a5',
  gas: '#d9b400',
  earthing: '#3c8f3c',
  conduit: '#7a7f87',
  cable: '#df490b',
  lowVoltage: '#5b62d6',
  rebar: '#4b5563',
};
const num = (v: number) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 0 });
const metres = (mm: number) =>
  (mm / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 2 }) + ' m';

/** Viditelné díly podle vrstev a izolované větve; `dim` jsou ty mimo ni. */
export function shownParts(lines: HiddenLines, v: HiddenView): HiddenPart[] {
  const on = lines.parts.filter((x) => v.layers.includes(x.layer));
  if (!v.isolate || !v.picked) return on;
  const branch = hiddenBranch(lines.parts, v.picked);
  return on.filter((x) => branch.has(x.key));
}
/** Vybere zdroj dílu tam, kde se upravuje. */
function openPart(x: HiddenPart, onLeave: () => void) {
  const s = useProjectStore.getState();
  onLeave();
  if (x.kind === 'pipe' || x.kind === 'bar') {
    s.setMainView('foundation');
    s.setHome(null);
    useNavStore.setState({
      foundationPart: { kind: x.kind === 'pipe' ? 'pipe' : 'rebar', id: x.sourceId, stage: null },
    });
    return;
  }
  const p = s.project;
  s.setMainView('plan');
  s.setHome(null);
  s.setFloor(x.floorId);
  s.setTool('select');
  s.select({ kind: x.kind === 'route' ? 'routeEdge' : 'device', id: x.sourceId });
  const e = p.routeEdges[x.sourceId];
  const ends = e ? [p.routeNodes[e.a]!, p.routeNodes[e.b]!] : [];
  if (ends.length) s.requestFocus(ends);
}
export function HiddenPanel({
  project: p,
  lines,
  range,
  onLeave,
}: {
  project: Project;
  /** null = žádná vrstva není zapnutá, nic se nepočítá. */
  lines: HiddenLines | null;
  range: { low: number; high: number };
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  const { hidden: h, set } = useVisualState();
  const change = (v: Partial<HiddenView>) => set({ hidden: { ...h, ...v } });
  const picked = lines?.parts.find((x) => x.key === h.picked);
  const branch = picked && lines ? hiddenBranch(lines.parts, picked.key) : null;
  const parts = branch ? lines!.parts.filter((x) => branch.has(x.key)) : [];
  const floor = (id: Id) => p.floors[id]?.name ?? '';
  return (
    <details className="visual-card" data-testid="hidden-panel" open={h !== FINISHED}>
      <summary>{t('visual.hidden.title')}</summary>
      <div className="row" role="group" aria-label={t('visual.hidden.title')}>
        {(Object.keys(HIDDEN_PRESETS) as HiddenPreset[]).map((k) => (
          <button
            key={k}
            data-testid={`hidden-${k}`}
            onClick={() =>
              set({ hidden: k === 'finished' ? FINISHED : { ...FINISHED, ...HIDDEN_PRESETS[k] } })
            }
          >
            {t(`visual.hidden.preset.${k}`)}
          </button>
        ))}
      </div>
      <div className="hidden-layers">
        {HIDDEN_LAYERS.map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              data-testid={`hidden-layer-${k}`}
              checked={h.layers.includes(k)}
              onChange={(e) =>
                change({
                  layers: e.target.checked ? [...h.layers, k] : h.layers.filter((x) => x !== k),
                })
              }
            />
            <i aria-hidden style={{ background: LAYER_COLORS[k] }} />
            {t(`visual.hidden.layer.${k}`)}
          </label>
        ))}
      </div>
      <label>
        <input
          type="checkbox"
          checked={h.finishes}
          onChange={() => change({ finishes: !h.finishes })}
        />{' '}
        {t('visual.hidden.finishes')}
      </label>
      <label>
        {t('visual.hidden.opacity', { pct: Math.round(h.opacity * 100) })}
        <input
          type="range"
          data-testid="hidden-opacity"
          {...{ min: 0.05, max: 1, step: 0.05, value: h.opacity }}
          onChange={(e) => change({ opacity: Number(e.target.value) })}
        />
      </label>
      <label>
        <input
          type="checkbox"
          data-testid="hidden-section"
          checked={h.sectionMm !== null}
          onChange={() =>
            change({
              sectionMm: h.sectionMm === null ? Math.round((range.low + range.high) / 2) : null,
            })
          }
        />{' '}
        {t('visual.hidden.section')}
      </label>
      {h.sectionMm !== null && (
        <>
          <input
            type="range"
            aria-label={t('visual.hidden.section')}
            {...{ min: Math.floor(range.low), max: Math.ceil(range.high), step: 10 }}
            value={h.sectionMm}
            onChange={(e) => change({ sectionMm: Number(e.target.value) })}
          />
          <NumberInput
            label={t('visual.hidden.sectionMm')}
            {...{ value: h.sectionMm, required: true }}
            onCommit={(n) => n !== null && change({ sectionMm: n })}
          />
        </>
      )}
      {lines && (
        <p data-testid="hidden-count">
          {t('visual.hidden.count', {
            count: shownParts(lines, h).length,
            hits: shownParts(lines, h).filter((x) => x.conflict).length,
          })}
        </p>
      )}
      {lines?.unsupported.map((u) => (
        <p key={u.kind} className="hint">
          {t(`visual.hidden.unsupported.${u.kind}`, { count: u.n })}
        </p>
      ))}
      {picked ? (
        <div data-testid="hidden-picked" data-source={picked.sourceId}>
          <h4>
            {t(`visual.hidden.layer.${picked.layer}`)} ·{' '}
            {picked.label || t('visual.hidden.noLabel')}
          </h4>
          <dl>
            <dt>{t('visual.hidden.height')}</dt>
            <dd>
              {num(picked.a[2])} → {num(picked.b[2])} mm · {floor(picked.floorId)}
            </dd>
            <dt>{t('visual.hidden.size')}</dt>
            <dd>
              {picked.diameterMm === null
                ? t('visual.hidden.noSize')
                : `Ø ${num(picked.diameterMm)} mm`}{' '}
              · {metres(picked.lengthMm)}
            </dd>
            <dt>{t('visual.hidden.joined')}</dt>
            <dd>
              {t('visual.hidden.branch', {
                count: parts.length,
                m: metres(parts.reduce((s, x) => s + x.lengthMm, 0)),
              })}
            </dd>
            <dt>{t('visual.hidden.stateName')}</dt>
            <dd>{t(`visual.hidden.state.${picked.state}`)}</dd>
            <dt>{t('visual.hidden.quantityName')}</dt>
            <dd>{t(`visual.hidden.quantity.${picked.quantity}`)}</dd>
            <dt>ID</dt>
            <dd>
              <code>{picked.sourceId}</code>
            </dd>
          </dl>
          {picked.conflict && <p role="alert">{t('visual.hidden.conflict')}</p>}
          <div className="row">
            <button
              data-testid="hidden-isolate"
              aria-pressed={h.isolate}
              onClick={() => change({ isolate: !h.isolate })}
            >
              {t('visual.hidden.isolate')}
            </button>
            <button data-testid="hidden-plan" onClick={() => openPart(picked, onLeave)}>
              {t('visual.hidden.plan')}
            </button>
            <button onClick={() => change({ picked: null, isolate: false })}>
              {t('visual.hidden.unpick')}
            </button>
          </div>
        </div>
      ) : (
        lines && <p>{t('visual.hidden.pick')}</p>
      )}
      {lines && lines.parts.some((x) => x.conflict) && (
        <button
          data-testid="hidden-next-conflict"
          onClick={() => {
            const list = shownParts(lines, { ...h, isolate: false }).filter((x) => x.conflict);
            const i = list.findIndex((x) => x.key === h.picked);
            const next = list[(i + 1) % list.length];
            if (next) change({ picked: next.key });
          }}
        >
          {t('visual.hidden.nextConflict')}
        </button>
      )}
      <small>{t('visual.hidden.note')}</small>
    </details>
  );
}
