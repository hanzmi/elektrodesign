import {
  type GeoPoint,
  type MapView,
  TILE,
  mapOffset,
  mapPoint,
  mapTiles,
  mapZoom,
} from '@ed/geometry';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CUZK_TERMS,
  type FoundAddress,
  MAP_LAYERS,
  MAP_ZOOM,
  type MapLayer,
  findAddress,
  inMap,
  intoMap,
  tileUrl,
} from '../cuzk';

const LAYERS = Object.keys(MAP_LAYERS) as MapLayer[];
const round = (n: number) => Math.round(n * 1e5) / 1e5;
const HEIGHT = 340;
type Hint = 'idle' | 'busy' | 'none' | 'error' | 'noPlace' | 'outside';

/** Výběr místa stavby: hledání adresy, poloha zařízení nebo klepnutí do mapy. */
export function SiteMap({
  place,
  address,
  onChange,
}: {
  place: GeoPoint | undefined;
  address: string;
  onChange: (place: GeoPoint, address?: string) => void;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<MapView>(
    place ? intoMap({ ...place, zoom: 17 }) : { lat: 49.8, lon: 15.5, zoom: 7 },
  );
  const [layer, setLayer] = useState<MapLayer>('map');
  const [query, setQuery] = useState(address);
  const [found, setFound] = useState<FoundAddress[]>([]);
  const [hint, setHint] = useState<Hint>('idle');
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  /** Prsty nebo myš na mapě; `moved` odliší posun od klepnutí. */
  const touch = useRef({ points: new Map<number, { x: number; y: number }>(), moved: 0, gap: 0 });

  /** Souřadnice události od středu mapy. */
  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };
  const zoomBy = (step: number, x = 0, y = 0) =>
    setView((v) => {
      const zoom = Math.min(MAP_ZOOM.max, Math.max(MAP_ZOOM.min, v.zoom + step));
      return zoom === v.zoom ? v : intoMap(mapZoom(v, zoom, x, y));
    });
  const pan = (x: number, y: number) =>
    setView((v) => intoMap({ ...mapPoint(v, x, y), zoom: v.zoom }));

  const wheel = useRef(zoomBy);
  useEffect(() => {
    const el = box.current!;
    const size = new ResizeObserver(() => setWidth(el.clientWidth));
    size.observe(el);
    let sum = 0;
    // React připojuje kolečko pasivně, posun okna by pak nešel zastavit
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      sum += e.deltaMode ? e.deltaY * 40 : e.deltaY;
      if (Math.abs(sum) < 60) return;
      const r = el.getBoundingClientRect();
      wheel.current(
        sum < 0 ? 1 : -1,
        e.clientX - r.left - r.width / 2,
        e.clientY - r.top - r.height / 2,
      );
      sum = 0;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      size.disconnect();
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  const mark = (p: GeoPoint, name?: string) => {
    setHint('idle');
    onChange({ lat: round(p.lat), lon: round(p.lon) }, name);
  };
  const show = (p: GeoPoint, name?: string) => {
    mark(p, name);
    setView({ lat: p.lat, lon: p.lon, zoom: 18 });
  };
  async function search() {
    if (!query.trim()) return;
    setHint('busy');
    setFound([]);
    try {
      const list = await findAddress(query.trim());
      setFound(list);
      setHint(list.length ? 'idle' : 'none');
    } catch {
      setHint('error');
    }
  }
  const locate = () => {
    setHint('busy');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const here = { lat: coords.latitude, lon: coords.longitude };
        if (inMap(here)) show(here);
        else setHint('outside');
      },
      () => setHint('noPlace'),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };
  const pin = place && mapOffset(view, place);
  const steps: Record<string, () => void> = {
    ArrowLeft: () => pan(-60, 0),
    ArrowRight: () => pan(60, 0),
    ArrowUp: () => pan(0, -60),
    ArrowDown: () => pan(0, 60),
    '+': () => zoomBy(1),
    '-': () => zoomBy(-1),
    Enter: () => mark(view),
  };
  return (
    <div className="site-map">
      <label>
        {t('siteMap.search')}
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            // Enter hledá, kartu stavby neukládá
            e.preventDefault();
            void search();
          }}
        />
      </label>
      <div className="diary-quick">
        <button type="button" disabled={hint === 'busy'} onClick={() => void search()}>
          {t('siteMap.find')}
        </button>
        <button type="button" disabled={hint === 'busy'} onClick={locate}>
          {t('siteMap.here')}
        </button>
        {LAYERS.map((l) => (
          <button key={l} type="button" aria-pressed={layer === l} onClick={() => setLayer(l)}>
            {t(`siteMap.layer.${l}`)}
          </button>
        ))}
        <button type="button" aria-label={t('siteMap.zoomIn')} onClick={() => zoomBy(1)}>
          +
        </button>
        <button type="button" aria-label={t('siteMap.zoomOut')} onClick={() => zoomBy(-1)}>
          −
        </button>
      </div>
      {found.length > 0 && (
        <ul className="site-map-found">
          {found.map((f) => (
            <li key={`${f.address} ${f.lat} ${f.lon}`}>
              <button
                type="button"
                onClick={() => {
                  show(f, f.address);
                  setFound([]);
                }}
              >
                {f.address}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div
        ref={box}
        className="site-map-view"
        style={{ height: HEIGHT }}
        role="application"
        tabIndex={0}
        aria-label={t('siteMap.label')}
        onKeyDown={(e) => {
          const step = steps[e.key];
          if (!step) return;
          e.preventDefault();
          step();
        }}
        onPointerDown={(e) => {
          if (e.button) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const s = touch.current;
          if (!s.points.size) s.moved = 0;
          s.points.set(e.pointerId, at(e));
          s.gap = 0;
        }}
        onPointerMove={(e) => {
          const s = touch.current;
          const old = s.points.get(e.pointerId);
          if (!old) return;
          const now = at(e);
          s.points.set(e.pointerId, now);
          if (s.points.size === 1) {
            s.moved += Math.hypot(now.x - old.x, now.y - old.y);
            if (s.moved > 6) pan(old.x - now.x, old.y - now.y);
            return;
          }
          // dva prsty přibližují po celých stupních
          s.moved = Infinity;
          const [a, b] = [...s.points.values()] as [typeof now, typeof now];
          const gap = Math.hypot(a.x - b.x, a.y - b.y);
          s.gap ||= gap;
          const step = Math.trunc(Math.log2(gap / s.gap) * 1.5);
          if (!step) return;
          zoomBy(step, (a.x + b.x) / 2, (a.y + b.y) / 2);
          s.gap = gap;
        }}
        onPointerUp={(e) => {
          const s = touch.current;
          if (!s.points.delete(e.pointerId) || s.points.size || s.moved > 6) return;
          const p = at(e);
          mark(mapPoint(view, p.x, p.y));
        }}
        onPointerCancel={(e) => touch.current.points.delete(e.pointerId)}
      >
        {mapTiles(view, width, HEIGHT).map((tile) => {
          const src = tileUrl(layer, view.zoom, tile.row, tile.col);
          return (
            <img
              key={src}
              src={src}
              alt=""
              draggable={false}
              referrerPolicy="no-referrer"
              width={TILE}
              height={TILE}
              style={{ left: tile.x + width / 2, top: tile.y + HEIGHT / 2 }}
              // mimo Česko dlaždice nejsou
              onError={(e) => (e.currentTarget.style.visibility = 'hidden')}
            />
          );
        })}
        {pin && (
          <svg
            className="site-map-pin"
            viewBox="0 0 24 32"
            width={30}
            height={40}
            style={{ left: pin.x + width / 2 - 15, top: pin.y + HEIGHT / 2 - 40 }}
            data-testid="site-map-pin"
            aria-hidden
          >
            <path d="M12 0a12 12 0 0 0-12 12c0 9 12 20 12 20s12-11 12-20a12 12 0 0 0-12-12z" />
            <circle cx={12} cy={12} r={4.5} />
          </svg>
        )}
      </div>
      <small role="status">{t(`siteMap.hint.${hint}`)}</small>
      <small>
        {t('siteMap.source')}{' '}
        <a href={CUZK_TERMS} target="_blank" rel="noreferrer">
          {t('siteMap.terms')}
        </a>
      </small>
    </div>
  );
}
