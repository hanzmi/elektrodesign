import type { SlidingPanel } from '@ed/core';
import {
  addPanel,
  flipSlideDirection,
  panelSpansMm,
  parsePanelWidth,
  removePanel,
  setPanelWidth,
  splitPanels,
} from '@ed/geometry';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Nejvíc dílců v nabídce počtu (omezení editoru). */
const MAX_PANELS = 8;

type PanelType = 'fixed' | 'start' | 'end';

/**
 * Dělení posuvné stěny (HST, PSK) na dílce: počet, šířka každého dílce (mm, zlomek nebo %)
 * a typ – fixní, nebo posuvný se směrem posunu. Výpočty dělá geometrie, tady se jen volají.
 */
export function SlidingPanelsEditor(props: {
  widthMm: number;
  panels: SlidingPanel[];
  onChange: (panels: SlidingPanel[]) => void;
  /** Přesune posuvnou rovinu na druhou stranu stěny (fixní dílce na opačnou). */
  onFlipSide: () => void;
}) {
  const { t } = useTranslation();
  const { widthMm, panels, onChange } = props;
  const spans = panelSpansMm(widthMm, panels);
  return (
    <fieldset className="sliding-panels" data-testid="sliding-panels">
      <legend>{t('panels.title')}</legend>
      <label>
        {t('panels.count')}
        <select
          value={panels.length}
          onChange={(e) => onChange(splitPanels(Number(e.target.value)))}
        >
          {Array.from({ length: MAX_PANELS }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {spans.map(({ startMm, endMm, panel }, i) => (
        <div className="sliding-panel" key={i}>
          <span className="sliding-panel-name">{t('panels.panel', { n: i + 1 })}</span>
          <PanelWidthInput
            label={t('panels.widthOf', { n: i + 1 })}
            valueMm={endMm - startMm}
            disabled={panels.length < 2}
            onCommit={(text) => {
              const mm = parsePanelWidth(text, widthMm);
              const next = mm === null ? null : setPanelWidth(panels, i, mm, widthMm);
              if (next) onChange(next);
              return !!next;
            }}
          />
          {panels.length > 1 && (
            <button
              aria-label={t('panels.removeOf', { n: i + 1 })}
              onClick={() => {
                const next = removePanel(panels, i);
                if (next) onChange(next);
              }}
            >
              ×
            </button>
          )}
          <select
            aria-label={t('panels.typeOf', { n: i + 1 })}
            value={panel.slide ?? 'fixed'}
            onChange={(e) => {
              const v = e.target.value as PanelType;
              onChange(
                panels.map((p, k) => (k === i ? { ...p, slide: v === 'fixed' ? null : v } : p)),
              );
            }}
          >
            <option value="fixed">{t('panels.fixed')}</option>
            <option value="start">{t('panels.slideStart')}</option>
            <option value="end">{t('panels.slideEnd')}</option>
          </select>
        </div>
      ))}
      <div className="row">
        {panels.length < MAX_PANELS && (
          <button onClick={() => onChange(addPanel(panels))}>{t('panels.add')}</button>
        )}
        {panels.some((p) => p.slide) && (
          <button onClick={() => onChange(flipSlideDirection(panels))}>{t('panels.flip')}</button>
        )}
      </div>
      <button onClick={props.onFlipSide}>{t('panels.flipSide')}</button>
      <p className="meta">{t('panels.hint')}</p>
    </fieldset>
  );
}

function PanelWidthInput(props: {
  label: string;
  valueMm: number;
  disabled: boolean;
  /** false = hodnota neprošla a zůstane v poli k opravě. */
  onCommit: (text: string) => boolean;
}) {
  const shown = String(Math.round(props.valueMm));
  const [v, setV] = useState(shown);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setV(shown);
    setBad(false);
  }, [shown]);
  const commit = () => {
    if (v === shown) return setBad(false);
    const ok = props.onCommit(v);
    setBad(!ok);
    // přijatou hodnotu přepíše efekt podle nového dělení
    if (ok) setV(shown);
  };
  return (
    <input
      aria-label={props.label}
      className="sliding-panel-width"
      value={v}
      disabled={props.disabled}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      aria-invalid={bad}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape' && v !== shown) {
          e.preventDefault();
          e.stopPropagation();
          setV(shown);
          setBad(false);
        }
      }}
    />
  );
}
