import {
  CommandError,
  type FoundationDig,
  type FoundationLayer,
  type FoundationStrip,
  type Project,
  execute,
  setFoundation,
} from '@ed/core';
import {
  type FoundationLayerTakeoff,
  blockFill,
  foundationGaps,
  foundationTakeoff,
  refineFoundationStrip,
} from '@ed/geometry';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore, userCtx } from '../store';
import { toNumber } from '../ui/number';
import { FoundationPlaces } from './FoundationPlaces';
import type { SlabView } from './FoundationSlab';
import { NumberField, OptionalNumberField } from './fields';

const fmt = (n: number, digits = 3) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const NO_DIG: FoundationDig = {
  ...{ leftMm: 0, rightMm: 0, slabMm: 0, sloped: false },
  ...{ grounds: [], pits: [] },
};
type Tool = Pick<SlabView, 'tool' | 'setTool'>;

/** Úroveň terénu, pracovní prostor a vlastní jámy; množství výkopu. */
export function FoundationExcavation({ tool, setTool }: Tool) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const f = p.foundation;
  const dig = f?.dig ?? NO_DIG;
  const save = (c: Partial<FoundationDig>) => {
    const next = { ...dig, ...c };
    const used =
      next.leftMm ||
      next.rightMm ||
      next.slabMm ||
      next.sloped ||
      next.grounds.length ||
      next.pits.length;
    dispatch(setFoundation({ dig: used ? next : null }));
  };
  const { excavationM3 } = foundationTakeoff(p);
  return (
    <>
      <h4>{t('foundation.excavation')}</h4>
      <div className="heat-fields">
        <OptionalNumberField
          label={t('foundation.field.groundMm')}
          min={-50000}
          value={f?.groundMm ?? null}
          placeholder={t('foundation.noExcavation')}
          testId="foundation-ground"
          onCommit={(groundMm) => dispatch(setFoundation({ groundMm }))}
        />
        {f && f.groundMm !== null && (
          <>
            {(['leftMm', 'rightMm', 'slabMm'] as const).map((k) => (
              <NumberField
                key={k}
                label={t(`foundation.dig.${k}`)}
                min={0}
                value={dig[k]}
                testId={`dig-${k}`}
                onCommit={(v) => save({ [k]: v })}
              />
            ))}
            <label className="foundation-check">
              <input
                type="checkbox"
                checked={dig.sloped}
                data-testid="dig-sloped"
                onChange={(e) => save({ sloped: e.target.checked })}
              />
              {t('foundation.dig.sloped')}
            </label>
          </>
        )}
      </div>
      {f && f.groundMm !== null && (
        <>
          <p className="hint">{t('foundation.dig.hint')}</p>
          <FoundationPlaces
            id="grounds"
            title={t('foundation.dig.grounds')}
            valueLabel={t('foundation.dig.level')}
            rows={dig.grounds.map(({ levelMm, ...x }) => ({ ...x, value: levelMm }))}
            onChange={(rows) =>
              save({ grounds: rows.map(({ value, ...x }) => ({ ...x, levelMm: value })) })
            }
            {...{ tool, setTool }}
          />
          <FoundationPlaces
            id="pits"
            title={t('foundation.dig.pits')}
            valueLabel={t('foundation.dig.bottom')}
            rows={dig.pits.map(({ bottomMm, ...x }) => ({ ...x, value: bottomMm }))}
            onChange={(rows) =>
              save({ pits: rows.map(({ value, ...x }) => ({ ...x, bottomMm: value })) })
            }
            {...{ tool, setTool }}
          />
          {excavationM3 !== null && (
            <p data-testid="dig-result">
              {t(dig.sloped ? 'foundation.dig.partial' : 'foundation.dig.result', {
                v: fmt(excavationM3),
              })}
            </p>
          )}
        </>
      )}
    </>
  );
}

/** Místa, kde vrstva pod deskou je, nebo má jinou tloušťku. */
export function LayerPlaces({
  layer,
  takeoff,
  index,
  save,
  ...tool
}: Tool & {
  layer: FoundationLayer;
  takeoff: FoundationLayerTakeoff;
  index: number;
  save: (v: FoundationLayer) => void;
}) {
  const { t } = useTranslation();
  const { area, zones, ...base } = layer;
  const write = (c: Partial<Pick<FoundationLayer, 'area' | 'zones'>>) => {
    const next = { area, zones, ...c };
    save({
      ...base,
      ...(next.area?.length && { area: next.area }),
      ...(next.zones?.length && { zones: next.zones }),
    });
  };
  return (
    <>
      <FoundationPlaces
        id={`area-${index}`}
        title={t('foundation.layer.area')}
        valueLabel={null}
        rows={(area ?? []).map((shape) => ({ name: '', shape, value: 0 }))}
        onChange={(rows) => write({ area: rows.map((x) => x.shape) })}
        {...tool}
      />
      <FoundationPlaces
        id={`zones-${index}`}
        title={t('foundation.layer.zones')}
        valueLabel={t('foundation.layer.zoneThickness')}
        min={0}
        rows={(zones ?? []).map(({ thicknessMm, ...x }) => ({ ...x, value: thicknessMm }))}
        onChange={(rows) =>
          write({ zones: rows.map(({ value, ...x }) => ({ ...x, thicknessMm: value })) })
        }
        {...tool}
      />
      {takeoff.parts.length > 0 && (
        <ul data-testid="layer-parts">
          {takeoff.parts.map((x, i) => (
            <li key={i}>
              {t('foundation.layer.part', {
                area: fmt(x.areaM2, 2),
                top: fmt(x.z1),
                bottom: fmt(x.z0),
                v: fmt(x.volumeM3),
              })}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Litý pas, výplň a tvárnice téhož pasu; výplň null = nejde určit. */
function amounts(p: Project, strip: FoundationStrip) {
  const t = foundationTakeoff(p);
  const x = t.strips.find((v) => v.strip.id === strip.id)!;
  const own = t.blockWalls.filter(
    ({ wall: { place } }) => place.kind === 'strip' && place.stripId === strip.id,
  );
  const fill = own.length ? blockFill(p) : null;
  const ids = new Set(own.map((v) => v.wall.id as string));
  const walls = fill?.walls.filter((v) => ids.has(v.key)) ?? [];
  return {
    cast: x.strip.blocks ? 0 : x.concreteM3,
    fill: x.strip.blocks
      ? x.concreteM3
      : walls.length && walls.every((v) => !v.missing)
        ? walls.reduce((n, v) => n + v.litres, 0) / 1000
        : null,
    blocks: x.strip.blocks ? x.blocks : walls.reduce((n, v) => n + v.pieces, 0) || null,
    excavation: t.excavationM3,
  };
}

/** Převod původního odhadu z tvárnic na litý pas a bednění s náhledem množství. */
export function RefineStrip({ strip }: { strip: FoundationStrip }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [d, set] = useState<{ cast: string; width: string } | null>(null);
  const castMm = toNumber(d?.cast.trim() || 'x');
  const width = d?.width.trim() ? toNumber(d.width) : undefined;
  const command =
    castMm > 0 && (width === undefined || width > 0)
      ? refineFoundationStrip({
          ...{ id: strip.id, castMm },
          ...(width !== undefined && { blockWidthMm: width }),
        })
      : null;
  const key = command && JSON.stringify(command.payload);
  const preview = useMemo(() => {
    if (!command) return null;
    try {
      const next = execute(p, command, userCtx).state;
      const had = new Set(foundationGaps(p).map((x) => JSON.stringify(x)));
      return {
        before: amounts(p, strip),
        after: amounts(next, strip),
        gaps: foundationGaps(next).filter((x) => !had.has(JSON.stringify(x))),
      };
    } catch (e) {
      if (e instanceof CommandError) return e.message;
      throw e;
    }
    // příkaz se liší jen obsahem
  }, [p, key]);
  const value = (v: number | null, unit: string) =>
    v === null ? t('foundation.refine.unknown') : `${fmt(v)} ${unit}`;
  return (
    <details
      data-testid="strip-refine"
      onToggle={(e) => set(e.currentTarget.open ? (d ?? { cast: '', width: '' }) : null)}
    >
      <summary>{t('foundation.refine.title')}</summary>
      <p className="hint">{t('foundation.refine.hint')}</p>
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (command && typeof preview === 'object') dispatch(command);
        }}
      >
        {(['cast', 'width'] as const).map((k) => (
          <label key={k}>
            {t(`foundation.refine.${k}`)}
            <input
              inputMode="decimal"
              value={d?.[k] ?? ''}
              placeholder={k === 'width' ? fmt(strip.widthMm) : ''}
              data-testid={`refine-${k}`}
              onChange={(e) => set({ ...(d ?? { cast: '', width: '' }), [k]: e.target.value })}
            />
          </label>
        ))}
        <button disabled={!preview || typeof preview === 'string'} data-testid="refine-apply">
          {t('foundation.refine.apply')}
        </button>
      </form>
      {typeof preview === 'string' && <p role="alert">{preview}</p>}
      {preview && typeof preview === 'object' && (
        <>
          <table data-testid="refine-preview">
            <thead>
              <tr>
                <th />
                <th>{t('foundation.refine.before')}</th>
                <th>{t('foundation.refine.after')}</th>
              </tr>
            </thead>
            <tbody>
              {(['cast', 'fill', 'blocks', 'excavation'] as const).map((k) => (
                <tr key={k}>
                  <th>{t(`foundation.refine.row.${k}`)}</th>
                  {[preview.before, preview.after].map((x, i) => (
                    <td key={i}>{value(x[k], k === 'blocks' ? 'ks' : 'm³')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {preview.gaps.length > 0 && (
            <p>
              {t('foundation.refine.missing')}{' '}
              {[...new Set(preview.gaps.map((x) => t(`foundation.gapField.${x.field}`)))].join(
                ', ',
              )}
            </p>
          )}
        </>
      )}
    </details>
  );
}
