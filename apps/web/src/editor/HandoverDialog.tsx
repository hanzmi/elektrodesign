import { HIDDEN_LAYERS, type HiddenLayer, hiddenLines } from '@ed/electrical';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import type { HandoverRequest } from '../compute/handover.worker';
import { safe } from '../export/panel-drawing';
import {
  HANDOVER_FORMATS,
  type Handover,
  type HandoverFormat,
  type HandoverOptions,
  handoverAssets,
} from '../export/house-model';
import { downloadBytes } from '../file';
import { useProjectStore } from '../store';
import { SelectField } from './fields';
import { useCables } from './routing';
import { type JobReply, useExportJob } from './useExportJob';
import { useVisualState } from './visual-state';
import { Window } from '../ui/window';

const MIME = {
  ifc: 'application/x-step',
  glb: 'model/gltf-binary',
  zip: 'application/zip',
} as const;

/** Domů → Exporty → Předat model domu: IFC pro projektanta, GLB a balíček pro Blender. */
export function HandoverDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const assets = useProjectStore((s) => s.assets);
  const { byCode } = useCatalog();
  const { list: cables } = useCables();
  const utcMs = useVisualState((s) => s.utcMs);
  const offered = useMemo(() => {
    const used = new Set(hiddenLines(p, cables).parts.map((x) => x.layer));
    return HIDDEN_LAYERS.filter((l) => used.has(l));
  }, [p, cables]);
  const [format, setFormat] = useState<HandoverFormat>('ifc');
  const [layers, setLayers] = useState<ReadonlySet<HiddenLayer>>(new Set());
  const [on, setOn] = useState({
    ...{ furniture: true, surroundings: false, lights: true, anonymous: false },
  });
  const { state, run, cancel } = useExportJob<HandoverOptions, Handover>(
    (project, options, reply) => {
      const w = new Worker(new URL('../compute/handover.worker.ts', import.meta.url), {
        type: 'module',
      });
      w.onmessage = (e: MessageEvent<JobReply<Handover>>) => reply(e.data);
      w.onerror = (e) => reply({ kind: 'error', message: e.message });
      const codes = new Set(Object.values(project.devices).map((d) => d.catalogCode));
      const used = options.format === 'ifc' ? [] : handoverAssets(project);
      w.postMessage({
        ...{ project, options, cables },
        items: [...codes].flatMap((c) => byCode.get(c) ?? []),
        assets: Object.fromEntries(used.flatMap((id) => (assets[id] ? [[id, assets[id]]] : []))),
      } satisfies HandoverRequest);
      return w;
    },
    (f) => downloadBytes(f.bytes, `${safe(f.title)}.${f.extension}`, MIME[f.extension]),
  );
  const check = (id: string, label: string, checked: boolean, change: () => void) => (
    <label key={id} className="drawing-check">
      <input type="checkbox" data-testid={'handover-' + id} checked={checked} onChange={change} />{' '}
      {label}
    </label>
  );
  const flags = (
    format === 'ifc'
      ? ['furniture', 'anonymous']
      : ['furniture', 'surroundings', 'lights', 'anonymous']
  ) as (keyof typeof on)[];
  return (
    <Window
      className="services handover"
      label={t('houseModel.title')}
      kind="live"
      onClose={onClose}
    >
      <SelectField
        label={t('houseModel.for')}
        testId="handover-format"
        value={format}
        options={HANDOVER_FORMATS.map((x) => [x, t('houseModel.format.' + x)])}
        onChange={(v) => setFormat(v as HandoverFormat)}
      />
      <p className="hint">{t('houseModel.hint.' + format)}</p>
      {flags.map((k) =>
        check(k, t('houseModel.option.' + k), on[k], () => setOn({ ...on, [k]: !on[k] })),
      )}
      {offered.length > 0 && (
        <fieldset>
          <legend>{t('houseModel.layers')}</legend>
          {offered.map((l) =>
            check('layer-' + l, t('visual.hidden.layer.' + l), layers.has(l), () => {
              const next = new Set(layers);
              if (!next.delete(l)) next.add(l);
              setLayers(next);
            }),
          )}
        </fieldset>
      )}
      <div className="row">
        {state.kind === 'running' ? (
          <>
            <span role="status">{t('houseModel.running')}</span>
            <button data-testid="handover-cancel" onClick={cancel}>
              {t('drawingSet.cancel')}
            </button>
          </>
        ) : (
          <button
            className="primary"
            data-testid="handover-run"
            disabled={!p.floorOrder.length}
            onClick={() =>
              run({ format, ...on, layers: offered.filter((l) => layers.has(l)), utcMs })
            }
          >
            {t('drawingSet.download')}
          </button>
        )}
      </div>
      {!p.floorOrder.length && <p>{t('home.need.floor')}</p>}
      {state.kind === 'error' && (
        <p role="alert">{t('houseModel.failed', { message: state.message })}</p>
      )}
      {(state.kind === 'cancelled' || state.kind === 'outdated') && (
        <p role="status">{t('drawingSet.' + state.kind)}</p>
      )}
      {state.kind === 'done' && (
        <section role="status" data-testid="handover-report">
          <h4>{t('houseModel.written')}</h4>
          <ul>
            {Object.entries(state.file.written).map(([k, n]) => (
              <li key={k}>
                {k}: {n.toLocaleString('cs-CZ')}
              </li>
            ))}
          </ul>
          <h4>{t('houseModel.protocol.omitted')}</h4>
          <ul>
            {state.file.omitted.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </section>
      )}
    </Window>
  );
}
