import { PanelLeftContractRegular, PanelRightContractRegular } from '@fluentui/react-icons';
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_LAYOUT,
  NARROW,
  PANEL_MAX,
  PANEL_MIN,
  type Side,
  fitWidths,
  useLayoutStore,
  useWindowWidth,
} from './layout';
import { IconAction } from './ui/controls';

/**
 * Ukotvený panel výkresu: jde sbalit do proužku a roztáhnout myší i klávesnicí.
 * Na úzké obrazovce je pod výkresem a otevřený je nejvýš jeden, takže nic nepřekryje.
 */
export function SidePanel(props: {
  side: Side;
  label: string;
  /** Panel k pohledu nepatří; obsah zůstane připojený. */
  hidden?: boolean;
  /** Obsah, který se do užšího panelu nevejde. */
  minWidth?: number;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { side, hidden, minWidth = 0 } = props;
  const { layout, setWidth, setOpen, setSheet } = useLayoutStore();
  const windowWidth = useWindowWidth();
  const narrow = windowWidth < NARROW;
  const open = narrow ? layout.sheet === side : layout.open[side];
  const width = Math.max(minWidth, fitWidths(layout, windowWidth)[side]);
  const toggle = () => (narrow ? setSheet(open ? null : side) : setOpen(side, !open));
  const name = t(`layout.${side}`);
  const sign = side === 'left' ? 1 : -1;

  const drag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const from = e.clientX;
    el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => setWidth(side, width + sign * (m.clientX - from));
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  const key = (e: KeyboardEvent) => {
    const next = {
      ArrowRight: width + sign * 16,
      ArrowLeft: width - sign * 16,
      Home: PANEL_MIN,
      End: PANEL_MAX,
      Enter: DEFAULT_LAYOUT.width[side],
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    setWidth(side, next);
  };

  return (
    <>
      {!hidden && (narrow || !open) && (
        <button
          type="button"
          className={`side-rail ${side}`}
          data-testid={`panel-show-${side}`}
          aria-expanded={open}
          onClick={toggle}
        >
          {name}
        </button>
      )}
      {!hidden && open && !narrow && (
        <div
          className={`side-resize ${side}`}
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={t('layout.resize', { name })}
          aria-valuemin={PANEL_MIN}
          aria-valuemax={PANEL_MAX}
          aria-valuenow={width}
          title={t('layout.resizeHint')}
          data-testid={`panel-resize-${side}`}
          onPointerDown={drag}
          onDoubleClick={() => setWidth(side, DEFAULT_LAYOUT.width[side])}
          onKeyDown={key}
        />
      )}
      <aside
        className={side === 'right' ? 'sidebar right' : 'sidebar'}
        aria-label={props.label}
        hidden={hidden || !open}
        style={{ '--panel-width': `${width}px` } as CSSProperties}
      >
        {!narrow && (
          <div className="side-head">
            <strong>{name}</strong>
            <IconAction
              small
              kind="quiet"
              data-testid={`panel-hide-${side}`}
              label={t('layout.hide', { name })}
              icon={side === 'left' ? <PanelLeftContractRegular /> : <PanelRightContractRegular />}
              onClick={toggle}
            />
          </div>
        )}
        {props.children}
      </aside>
    </>
  );
}
