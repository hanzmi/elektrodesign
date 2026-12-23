import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

const MIN = 0.25;
const MAX = 6;
/** Posun ukazatele (px), od kterého jde o posun pohledu, ne o klik. */
const PAN_PX = 4;

/** Je bod na posuvníku rámu? Tam platí běžné posouvání, ne posun tažením ani přiblížení. */
function onScrollbar(el: HTMLElement, e: { clientX: number; clientY: number }): boolean {
  const r = el.getBoundingClientRect();
  return (
    e.clientX >= r.left + el.clientLeft + el.clientWidth ||
    e.clientY >= r.top + el.clientTop + el.clientHeight
  );
}

/**
 * Rám s přiblížením obsahu: kolečko u kurzoru, tlačítka, posun tažením za prázdné místo.
 * `zoom` null = obsah na šířku rámu. Prvky se `data-nopan` (a vše v nich) posun nespouštějí.
 */
export function ZoomBox(props: {
  /** Šířka obsahu při 100 %, px. */
  width: number;
  testId: string;
  /** Kam se vykreslí tlačítka přiblížení (řádek záložek), ať neubírají výšku obsahu. */
  barHost: HTMLElement | null;
  /** Oddálení se zastaví na zobrazení celého obsahu (jinak na 25 %). */
  stopAtFit?: boolean;
  /** Popis výchozího přiblížení; bez něj „na šířku“. */
  fitLabel?: string;
  children: (zoom: number | null) => ReactNode;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  // bod obsahu (podíl šířky a výšky), který má po změně měřítka zůstat pod kurzorem
  const anchor = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(
    null,
  );

  const content = () => box.current?.firstElementChild ?? null;
  const zoomBy = (factor: number, at?: { x: number; y: number }) => {
    const r = content()?.getBoundingClientRect();
    const b = box.current?.getBoundingClientRect();
    if (!r || !b || r.width === 0) return;
    const p = at ?? { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    anchor.current = {
      fx: (p.x - r.left) / r.width,
      fy: (p.y - r.top) / r.height,
      x: p.x - b.left,
      y: p.y - b.top,
    };
    const next = Math.min(MAX, (r.width / props.width) * factor);
    if (props.stopAtFit) {
      const w = props.width * next;
      const el = box.current!;
      const fits = w <= el.clientWidth && (w * r.height) / r.width <= el.clientHeight;
      setZoom(fits ? null : next);
    } else setZoom(Math.max(MIN, next));
  };

  useLayoutEffect(() => {
    const a = anchor.current;
    const r = content()?.getBoundingClientRect();
    if (!a || !r || !box.current) return;
    anchor.current = null;
    box.current.scrollLeft = a.fx * r.width - a.x;
    box.current.scrollTop = a.fy * r.height - a.y;
  }, [zoom]);

  // React registruje kolečko pasivně, stránka by se zároveň posouvala
  const wheel = useRef(zoomBy);
  useEffect(() => {
    wheel.current = zoomBy;
  });
  useEffect(() => {
    const el = box.current!;
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey || onScrollbar(el, e)) return;
      e.preventDefault();
      wheel.current(Math.exp(-e.deltaY * 0.0015), { x: e.clientX, y: e.clientY });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const buttons = [
    ['out', '−', () => zoomBy(1 / 1.25)],
    ['in', '+', () => zoomBy(1.25)],
    ['fit', '⤢', () => setZoom(null)],
  ] as const;
  return (
    <div className="zoom-box">
      {props.barHost &&
        createPortal(
          <div className="zoom-box-bar" role="group" aria-label={t('panelView.zoom')}>
            {buttons.map(([key, sign, run]) => (
              <button
                key={key}
                type="button"
                title={t(`zoom.${key}`)}
                aria-label={t(`zoom.${key}`)}
                data-testid={`${props.testId}-${key}`}
                onClick={run}
              >
                {sign}
              </button>
            ))}
            <span
              className="hint"
              title={t('panelView.zoomHint')}
              data-testid={`${props.testId}-value`}
            >
              {zoom === null
                ? (props.fitLabel ?? t('panelView.zoomFit'))
                : `${Math.round(zoom * 100)} %`}
            </span>
          </div>,
          props.barHost,
        )}
      <div
        ref={box}
        className="zoom-box-view"
        data-testid={`${props.testId}-box`}
        onPointerDown={(e) => {
          const el = box.current!;
          pan.current = null;
          if (e.button !== 0 || (e.target as Element).closest('[data-nopan]')) return;
          if (onScrollbar(el, e)) return;
          pan.current = {
            x: e.clientX,
            y: e.clientY,
            left: el.scrollLeft,
            top: el.scrollTop,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          const s = pan.current;
          if (!s) return;
          if (e.buttons === 0) {
            // tlačítko puštěné mimo rám
            pan.current = null;
            return;
          }
          const [dx, dy] = [e.clientX - s.x, e.clientY - s.y];
          if (!s.moved && Math.hypot(dx, dy) < PAN_PX) return;
          if (!s.moved) {
            s.moved = true;
            // posun pokračuje, i když ukazatel z rámu vyjede
            box.current!.setPointerCapture(e.pointerId);
          }
          box.current!.scrollLeft = s.left - dx;
          box.current!.scrollTop = s.top - dy;
        }}
        onClickCapture={(e) => {
          // konec posunu není klik (na volném místě lišty by přesunul vybraný přístroj)
          if (pan.current?.moved) e.stopPropagation();
          pan.current = null;
        }}
      >
        {props.children(zoom)}
      </div>
    </div>
  );
}
