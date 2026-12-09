import { ROUTE_LAYINGS, type OpeningKind, type RouteLaying, type WallType } from '@ed/core';
import { resolveFloorRooms } from '@ed/geometry';
import { type ReactElement, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Panel } from './Panel';
import { LAYING_COLOR } from './RouteLayer';

const INK = '#344054';
const WALL = '#475467';

/** Dlaždice s nákresem a popiskem – stejný vzhled jako dlaždice prvků. */
function Tile(props: {
  label: string;
  pressed: boolean;
  thumb: ReactElement;
  onClick: () => void;
  testId: string;
  value: string;
}) {
  return (
    <li>
      <button
        data-testid={props.testId}
        data-value={props.value}
        aria-pressed={props.pressed}
        onClick={props.onClick}
      >
        <span className="catalog-icon" aria-hidden>
          <svg viewBox="0 0 52 52" width="52" height="52">
            {props.thumb}
          </svg>
        </span>
        <span className="catalog-name">{props.label}</span>
      </button>
    </li>
  );
}

/** Řez stěnou v půdorysu podle typu (tloušťka a výplň jako ve výkresu). */
function wallThumb(type: WallType): ReactElement {
  const h = { exterior: 16, loadBearing: 13, partition: 8, drywall: 6 }[type];
  const y = 26 - h / 2;
  if (type === 'drywall') {
    return (
      <g>
        <rect x={4} y={y} width={44} height={h} fill="#fff" stroke={WALL} strokeWidth={1.5} />
        <line x1={4} y1={26} x2={48} y2={26} stroke={WALL} strokeDasharray="3 2" />
      </g>
    );
  }
  return (
    <g>
      <defs>
        <pattern id={`hatch-${type}`} width="5" height="5" patternUnits="userSpaceOnUse">
          <path d="M0 5 L5 0" stroke="#fff" strokeWidth="1" opacity="0.5" />
        </pattern>
      </defs>
      <rect x={4} y={y} width={44} height={h} fill={WALL} />
      {type === 'loadBearing' && (
        <rect x={4} y={y} width={44} height={h} fill={`url(#hatch-${type})`} />
      )}
      {type === 'exterior' && <rect x={4} y={y + h - 4} width={44} height={4} fill="#d0d5dd" />}
    </g>
  );
}

/** Otvor ve stěně v půdorysu (dveře s obloukem, okno, posuvné…). */
function openingThumb(kind: OpeningKind): ReactElement {
  const wall = (
    <>
      <rect x={2} y={30} width={10} height={8} fill={WALL} />
      <rect x={40} y={30} width={10} height={8} fill={WALL} />
    </>
  );
  const st = { stroke: INK, strokeWidth: 1.5, fill: 'none' };
  const body: Record<OpeningKind, ReactElement> = {
    door: (
      <>
        <line x1={12} y1={30} x2={12} y2={4} {...st} />
        <path d="M12 4 A26 26 0 0 1 38 30" {...st} strokeDasharray="2 2" />
      </>
    ),
    frenchDoor: (
      <>
        <line x1={12} y1={30} x2={12} y2={16} {...st} />
        <line x1={40} y1={30} x2={40} y2={16} {...st} />
        <path d="M12 16 A14 14 0 0 1 26 30" {...st} strokeDasharray="2 2" />
        <path d="M40 16 A14 14 0 0 0 26 30" {...st} strokeDasharray="2 2" />
      </>
    ),
    pocketDoor: (
      <>
        <line x1={4} y1={34} x2={30} y2={34} {...st} />
        <line x1={2} y1={30} x2={12} y2={30} stroke="#fff" strokeWidth={1} />
        <path d="M22 24 L30 24 M27 21 L30 24 L27 27" {...st} />
      </>
    ),
    window: (
      <>
        <rect x={12} y={30} width={28} height={8} {...st} />
        <line x1={12} y1={34} x2={40} y2={34} {...st} />
      </>
    ),
    liftSlide: (
      <>
        <line x1={12} y1={32} x2={30} y2={32} {...st} />
        <line x1={22} y1={36} x2={40} y2={36} {...st} />
        <path d="M24 24 L34 24 M31 21 L34 24 L31 27" {...st} />
      </>
    ),
    tiltSlide: (
      <>
        <line x1={12} y1={32} x2={30} y2={32} {...st} />
        <line x1={22} y1={36} x2={40} y2={36} {...st} />
        <path d="M18 24 L28 24 M25 21 L28 24 L25 27 M28 24 L28 18" {...st} />
      </>
    ),
    gate: (
      <>
        <line x1={12} y1={34} x2={40} y2={34} {...st} strokeDasharray="4 2" />
        <line x1={12} y1={20} x2={40} y2={20} {...st} strokeDasharray="4 2" />
      </>
    ),
    passage: <line x1={12} y1={26} x2={40} y2={26} {...st} strokeDasharray="1 3" />,
  };
  return (
    <g>
      {wall}
      {body[kind]}
    </g>
  );
}

/** Uložení trasy: barva čáry jako v půdorysu a náznak, kde vede (stěna, podlaha, strop…). */
function layingThumb(laying: RouteLaying): ReactElement {
  const c = LAYING_COLOR[laying];
  const line = { stroke: c, strokeWidth: 3, fill: 'none', strokeLinecap: 'round' as const };
  const base: Partial<Record<RouteLaying, ReactElement>> = {
    wallChase: (
      <>
        <rect x={4} y={18} width={44} height={16} fill={WALL} />
        <line x1={8} y1={26} x2={44} y2={26} {...line} />
      </>
    ),
    floorConduit: (
      <>
        <line x1={4} y1={40} x2={48} y2={40} stroke={WALL} strokeWidth={3} />
        <line x1={8} y1={34} x2={44} y2={34} {...line} />
      </>
    ),
    ceilingConduit: (
      <>
        <line x1={4} y1={12} x2={48} y2={12} stroke={WALL} strokeWidth={3} />
        <line x1={8} y1={18} x2={44} y2={18} {...line} />
      </>
    ),
    trunking: (
      <>
        <rect x={4} y={14} width={44} height={8} fill={WALL} />
        <rect x={8} y={24} width={36} height={8} rx={1} fill="none" stroke={c} strokeWidth={2} />
      </>
    ),
    tray: (
      <>
        <path d="M8 22 L8 32 L44 32 L44 22" fill="none" stroke={c} strokeWidth={2.5} />
        <line x1={12} y1={28} x2={40} y2={28} stroke={INK} strokeWidth={1} />
      </>
    ),
    drywall: (
      <>
        <rect x={4} y={20} width={44} height={12} fill="#fff" stroke={WALL} strokeWidth={1.5} />
        <line x1={8} y1={26} x2={44} y2={26} {...line} />
      </>
    ),
  };
  return base[laying] ?? <line x1={8} y1={26} x2={44} y2={26} {...line} />;
}

export const WALL_TYPES: WallType[] = ['exterior', 'loadBearing', 'partition', 'drywall'];
export const OPENING_KINDS: OpeningKind[] = [
  'door',
  'frenchDoor',
  'pocketDoor',
  'window',
  'liftSlide',
  'tiltSlide',
  'gate',
  'passage',
];

/** Nástroje, pro které má katalog vlastní obsah (jinak se ukazují prvky). */
export const hasToolCatalog = (tool: string) =>
  tool === 'wall' || tool === 'opening' || tool === 'route' || tool === 'room';

const centroid = (poly: readonly { x: number; y: number }[] | null) => {
  if (!poly || poly.length === 0) return { x: 0, y: 0 };
  const n = poly.length;
  return {
    x: Math.round(poly.reduce((s, p) => s + p.x, 0) / n),
    y: Math.round(poly.reduce((s, p) => s + p.y, 0) / n),
  };
};

const m2 = (v: number) =>
  v.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Místnosti podlaží pod sebou (číslo, název, typ, plocha); klik místnost vybere v půdorysu. */
function RoomList() {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const floorId = useProjectStore((s) => s.floorId);
  const selection = useProjectStore((s) => s.selection);
  const select = useProjectStore((s) => s.select);
  const requestFocus = useProjectStore((s) => s.requestFocus);
  const rows = useMemo(() => {
    if (!floorId) return [];
    const resolved = new Map(resolveFloorRooms(project, floorId).rooms.map((r) => [r.id, r]));
    return Object.values(project.rooms)
      .filter((r) => r.floorId === floorId)
      .map((r) => ({
        room: r,
        area: resolved.get(r.id)?.areaM2 ?? null,
        polygon: resolved.get(r.id)?.polygon ?? null,
      }))
      .sort(
        (a, b) =>
          // očíslované napřed, bez čísla na konec
          Number(!a.room.number) - Number(!b.room.number) ||
          (a.room.number || a.room.name).localeCompare(b.room.number || b.room.name, 'cs', {
            numeric: true,
          }) ||
          // stejné číslo/název: podle polohy v půdorysu shora zleva
          centroid(a.polygon).y - centroid(b.polygon).y ||
          centroid(a.polygon).x - centroid(b.polygon).x,
      );
  }, [project, floorId]);
  if (rows.length === 0) return <p className="hint">{t('catalog.noRooms')}</p>;
  const total = rows.reduce((s, r) => s + (r.area ?? 0), 0);
  return (
    <>
      <ul className="room-list" data-testid="room-list">
        {rows.map(({ room, area, polygon }) => (
          <li key={room.id}>
            <button
              data-testid="room-list-item"
              aria-pressed={selection?.kind === 'room' && selection.id === room.id}
              onClick={() => {
                select({ kind: 'room', id: room.id });
                // přiblížit na místnost (s okrajem, aby byl vidět i kontext)
                if (polygon && polygon.length > 0) requestFocus(polygon);
              }}
            >
              <span className="room-no">{room.number || '—'}</span>
              <span className="room-main">
                <span className="room-name">{room.name || t('room.unnamed')}</span>
                <span className="catalog-meta">{t(`roomType.${room.type}`)}</span>
              </span>
              <span className="room-area">{area === null ? '—' : `${m2(area)} m²`}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="meta room-total" data-testid="room-total">
        {t('catalog.roomTotal', { count: rows.length, area: m2(total) })}
      </p>
    </>
  );
}

/**
 * Katalog podle zapnutého nástroje (jako v Cedreu): Stěna = typy stěn, Otvor = druhy otvorů,
 * Trasa = způsoby uložení. Klik na dlaždici nastaví, co nástroj kreslí.
 */
export function ToolCatalog() {
  const { t } = useTranslation();
  const tool = useProjectStore((s) => s.tool);
  const settings = useProjectStore((s) => s.settings);
  const updateSettings = useProjectStore((s) => s.updateSettings);
  if (!hasToolCatalog(tool)) return null;
  const title = t(`catalog.forTool.${tool}`);
  return (
    <Panel title={title} storeKey="catalog" className="catalog-panel" testId="tool-catalog">
      {tool === 'room' && <RoomList />}
      <ul className="catalog-list" hidden={tool === 'room'}>
        {tool === 'wall' &&
          WALL_TYPES.map((v) => (
            <Tile
              key={v}
              value={v}
              testId="tool-catalog-item"
              label={t(`wallType.${v}`)}
              pressed={settings.wallType === v}
              thumb={wallThumb(v)}
              onClick={() => updateSettings({ wallType: v })}
            />
          ))}
        {tool === 'opening' &&
          OPENING_KINDS.map((v) => (
            <Tile
              key={v}
              value={v}
              testId="tool-catalog-item"
              label={t(`openingKind.${v}`)}
              pressed={settings.openingKind === v}
              thumb={openingThumb(v)}
              onClick={() => updateSettings({ openingKind: v })}
            />
          ))}
        {tool === 'route' &&
          ROUTE_LAYINGS.filter((l): l is Exclude<RouteLaying, 'riser'> => l !== 'riser').map(
            (v) => (
              <Tile
                key={v}
                value={v}
                testId="tool-catalog-item"
                label={t(`laying.${v}`)}
                pressed={settings.routeLaying === v}
                thumb={layingThumb(v)}
                onClick={() => updateSettings({ routeLaying: v })}
              />
            ),
          )}
      </ul>
    </Panel>
  );
}
