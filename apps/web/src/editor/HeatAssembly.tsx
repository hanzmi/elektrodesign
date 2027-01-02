import type { HeatAssembly, HeatLayer, HeatMaterial, HeatSettings, Project } from '@ed/core';
import {
  type HeatOuter,
  type HeatSide,
  MAX_BOUND_RATIO,
  assemblyU,
  defaultOuter,
  modelLayers,
  surfaceLayers,
  wallKey,
} from '@ed/services';
import { useTranslation } from 'react-i18next';
import { Action } from '../ui/controls';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';

const fmt = (n: number | null, digits: number) =>
  n === null ? '—' : n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Skladba konstrukce: zadaná, nebo z vrstev stěn ve výkresu, mají-li ji všechny stejnou. */
export function assemblyFor(p: Project, key: string) {
  const own = p.heat?.assemblies?.[key];
  const sets = Object.values(p.walls)
    .filter((w) => wallKey(w) === key)
    .map(modelLayers);
  const mixed = sets.some((x) => !same(x, sets[0]));
  const assembly: HeatAssembly = own ?? {
    layers: mixed ? [] : (sets[0] ?? surfaceLayers(p, key)),
  };
  const outer = assembly.outer ?? defaultOuter(p, key);
  return {
    assembly,
    own: !!own,
    mixed: !own && mixed,
    outer,
    result: assemblyU(assembly, p.heat?.materials, key.split(':')[0] as HeatSide, outer),
  };
}

/** Názvy materiálů ve skladbách i ve stěnách, které se do výpočtu berou z výkresu. */
export function usedMaterials(p: Project, keys: readonly string[]): string[] {
  const layers = keys.flatMap((key) => {
    if (key.startsWith('opening:')) return [];
    const { assembly, mixed } = assemblyFor(p, key);
    return mixed
      ? Object.values(p.walls)
          .filter((w) => wallKey(w) === key)
          .flatMap(modelLayers)
      : assembly.layers;
  });
  const names = layers.flatMap((l) => [
    ...(l.r === undefined ? [l.material] : []),
    ...(l.bridge ? [l.bridge.material] : []),
  ]);
  return [...new Set([...names, ...Object.keys(p.heat?.materials ?? {})])]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'cs'));
}

/** Úprava skladby jedné konstrukce. */
export function AssemblyEditor(props: {
  project: Project;
  id: string;
  name: string;
  materials: readonly string[];
  /** Konstrukce, ze kterých jde skladbu převzít. */
  others: [string, string][];
  onChange: (a: HeatAssembly | null) => void;
}) {
  const { t } = useTranslation();
  const { project: p, id, name } = props;
  const { assembly, own, mixed, outer, result } = assemblyFor(p, id);
  const { layers } = assembly;
  const setLayers = (next: HeatLayer[]) => props.onChange({ ...assembly, layers: next });
  const setLayer = (i: number, c: { [K in keyof HeatLayer]?: HeatLayer[K] | null }) =>
    setLayers(
      layers.map((l, k) =>
        k === i
          ? (Object.fromEntries(
              Object.entries({ ...l, ...c }).filter(([, v]) => v != null),
            ) as unknown as HeatLayer)
          : l,
      ),
    );
  const wallMm = id.startsWith('wall:') ? Number(id.split(':')[2]) : null;
  const label = (key: string, i: number) => `${t(`heat.${key}`)} ${i + 1}, ${name}`;
  return (
    <div className="heat-assembly" data-testid="heat-assembly">
      <div className="heat-fields">
        <SelectField
          label={t('heat.outer')}
          value={assembly.outer ?? ''}
          options={[
            ['', t('heat.outerAuto', { value: t(`heat.outerOf.${defaultOuter(p, id)}`) })],
            ...(['air', 'ground', 'room'] as const).map(
              (x) => [x, t(`heat.outerOf.${x}`)] as [string, string],
            ),
          ]}
          testId="heat-outer"
          onChange={(v) => {
            const next = { ...assembly };
            delete next.outer;
            props.onChange(v ? { ...next, outer: v as HeatOuter } : next);
          }}
        />
        {props.others.length > 0 && (
          <SelectField
            label={t('heat.copyFrom')}
            value=""
            options={[['', '—'], ...props.others]}
            testId="heat-copy"
            onChange={(v) => {
              if (v) setLayers(structuredClone(assemblyFor(p, v).assembly.layers));
            }}
          />
        )}
      </div>
      {mixed && <p className="hint">{t('heat.mixed')}</p>}
      {!own && layers.length > 0 && <p className="hint">{t('heat.fromModel')}</p>}
      {layers.length > 0 && (
        <table className="ui-table">
          <thead>
            <tr>
              <th>{t('heat.layer')}</th>
              <th>{t('heat.thickness')}</th>
              <th>{t('heat.fixedR')}</th>
              <th>{t('heat.stud')}</th>
              <th>{t('heat.studPct')}</th>
              <th>{t('heat.layerR')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {layers.map((l, i) => (
              <tr key={i} data-testid="heat-layer">
                <td className="wide">
                  <TextField
                    label=""
                    ariaLabel={label('layer', i)}
                    value={l.material}
                    suggestions={props.materials}
                    onCommit={(v) => setLayer(i, { material: v.trim() })}
                  />
                </td>
                <td>
                  <NumberField
                    label=""
                    ariaLabel={label('thickness', i)}
                    value={l.thicknessMm}
                    onCommit={(thicknessMm) => {
                      if (thicknessMm > 0) setLayer(i, { thicknessMm });
                    }}
                  />
                </td>
                <td>
                  <OptionalNumberField
                    label=""
                    ariaLabel={label('fixedR', i)}
                    value={l.r ?? null}
                    onCommit={(r) => setLayer(i, { r })}
                  />
                </td>
                <td className="wide">
                  <TextField
                    label=""
                    ariaLabel={label('stud', i)}
                    value={l.bridge?.material ?? ''}
                    suggestions={props.materials}
                    onCommit={(v) =>
                      setLayer(i, {
                        bridge: v.trim()
                          ? { material: v.trim(), pct: l.bridge?.pct ?? null }
                          : null,
                      })
                    }
                  />
                </td>
                <td>
                  {l.bridge && (
                    <OptionalNumberField
                      label=""
                      ariaLabel={label('studPct', i)}
                      value={l.bridge.pct}
                      onCommit={(pct) => {
                        if (pct === null || (pct > 0 && pct < 100))
                          setLayer(i, { bridge: { ...l.bridge!, pct } });
                      }}
                    />
                  )}
                </td>
                <td>{fmt(result.layers[i] ?? null, 3)}</td>
                <td>
                  <Action
                    kind="danger"
                    small
                    onClick={() => setLayers(layers.filter((_, k) => k !== i))}
                  >
                    {t('action.delete')}
                  </Action>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="heat-actions">
        <Action
          small
          data-testid="heat-add-layer"
          onClick={() =>
            setLayers([
              ...layers,
              {
                material: '',
                // první vrstva stěny začne na celé tloušťce, další na tom, co do ní zbývá
                thicknessMm: Math.max(1, (wallMm ?? 100) - result.thicknessMm),
              },
            ])
          }
        >
          {t('heat.addLayer')}
        </Action>
        {own && (
          <Action small data-testid="heat-drop-assembly" onClick={() => props.onChange(null)}>
            {t('heat.dropAssembly')}
          </Action>
        )}
      </div>
      {layers.length > 0 && (
        <p data-testid="heat-assembly-u">
          {t('heat.assemblyU', {
            u: fmt(result.u, 3),
            mm: fmt(result.thicknessMm, 1),
            outer: t(`heat.outerOf.${outer}`),
          })}
        </p>
      )}
      {result.missing.length > 0 && (
        <p className="error">
          {t('heat.missingLambda', {
            names: result.missing.map((x) => x || t('heat.unnamed')).join(', '),
          })}
        </p>
      )}
      {result.missingShare && <p className="error">{t('heat.issue.noShare')}</p>}
      {wallMm !== null && layers.length > 0 && Math.abs(result.thicknessMm - wallMm) > 0.5 && (
        <p className="hint">{t('heat.thicknessDiffers', { mm: fmt(wallMm, 1) })}</p>
      )}
      {result.boundRatio > MAX_BOUND_RATIO && <p className="error">{t('heat.issue.boundRatio')}</p>}
      <p className="hint">{t('heat.assemblyHint')}</p>
    </div>
  );
}

/** Vodivosti materiálů, společné všem skladbám projektu. */
export function MaterialTable(props: {
  names: readonly string[];
  materials: NonNullable<HeatSettings['materials']>;
  onChange: (name: string, m: HeatMaterial | null) => void;
}) {
  const { t } = useTranslation();
  if (!props.names.length) return null;
  return (
    <>
      <h4>{t('heat.materials')}</h4>
      <table className="ui-table" data-testid="heat-materials">
        <thead>
          <tr>
            <th>{t('heat.layer')}</th>
            <th>{t('heat.lambda')}</th>
            <th>{t('heat.source')}</th>
          </tr>
        </thead>
        <tbody>
          {props.names.map((name) => {
            const m = props.materials[name];
            return (
              <tr key={name}>
                <td>{name}</td>
                <td>
                  <OptionalNumberField
                    label=""
                    ariaLabel={`${t('heat.lambda')} ${name}`}
                    value={m?.lambda ?? null}
                    onCommit={(lambda) =>
                      props.onChange(name, lambda === null ? null : { source: '', ...m, lambda })
                    }
                  />
                </td>
                <td className="wide">
                  {m && (
                    <TextField
                      label=""
                      ariaLabel={`${t('heat.source')} ${name}`}
                      value={m.source}
                      onCommit={(source) => props.onChange(name, { ...m, source })}
                    />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">{t('heat.lambdaHint')}</p>
    </>
  );
}
