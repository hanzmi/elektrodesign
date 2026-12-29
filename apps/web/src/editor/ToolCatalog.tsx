import { floorRooms } from '@ed/geometry';
import { type Profession, unitProfession } from '../professions';
import {
  ROUTE_LAYINGS,
  UNIT_KINDS,
  type OpeningKind,
  type RouteLaying,
  type WallType,
} from '@ed/core';
import { type ReactElement, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Panel } from './Panel';
import { LAYING_COLOR } from './RouteLayer';

const INK = '#344054';
const WALL = '#475467';

/** Řez stěnou v půdorysu podle typu (tloušťka a výplň jako ve výkresu). */
export function wallThumb(type: WallType): ReactElement {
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
export function openingThumb(kind: OpeningKind): ReactElement {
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
export function layingThumb(laying: RouteLaying): ReactElement {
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
export const hasToolCatalog = (tool: string) => tool === 'room';

/** Nástroje s galerií v ribbonu – levý panel se u nich skryje, ať má plátno víc místa. */
export const hasRibbonGallery = (tool: string) =>
  tool === 'wall' || tool === 'opening' || tool === 'route' || tool === 'riser';

/** Uložení, která kreslí nástroj Trasa (stoupačka má vlastní nástroj). */
export const TOOL_LAYINGS = ROUTE_LAYINGS.filter(
  (l): l is Exclude<RouteLaying, 'riser'> => l !== 'riser',
);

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
    return floorRooms(project, floorId, t('room.unnamed'));
  }, [project, floorId, t]);
  if (rows.length === 0) return <p className="hint">{t('catalog.noRooms')}</p>;
  const total = rows.reduce((s, r) => s + (r.areaM2 ?? 0), 0);
  return (
    <>
      <ul className="room-list" data-testid="room-list">
        {rows.map(({ id, label, areaM2: area, polygon }) => {
          const room = project.rooms[id]!;
          return (
            <li key={room.id}>
              <button
                data-testid="room-list-item"
                aria-pressed={selection?.kind === 'room' && selection.id === room.id}
                onClick={() => {
                  useProjectStore.setState({ placementTool: null });
                  select({ kind: 'room', id: room.id });
                  // přiblížit na místnost (s okrajem, aby byl vidět i kontext)
                  if (polygon && polygon.length > 0) requestFocus(polygon);
                }}
              >
                {room.number && <span className="room-no">{room.number}</span>}
                <span className="room-main">
                  <span className="room-name">
                    {room.number && label.startsWith(room.number)
                      ? label.slice(room.number.length).trim()
                      : label}
                  </span>
                  {room.name !== t(`roomType.${room.type}`) && (
                    <span className="catalog-meta">{t(`roomType.${room.type}`)}</span>
                  )}
                </span>
                <span className="room-area">{area === null ? '—' : `${m2(area)} m²`}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="meta room-total" data-testid="room-total">
        {t('catalog.roomTotal', { count: rows.length, area: m2(total) })}
      </p>
    </>
  );
}

/** Levý panel s nástrojem Místnost: seznam místností podlaží (ostatní nástroje mají galerii v ribbonu). */
export function ToolCatalog() {
  const { t } = useTranslation();
  const tool = useProjectStore((s) => s.tool);
  const placing = useProjectStore((s) => s.placementTool === 'room');
  if (!hasToolCatalog(tool)) return null;
  return (
    <Panel
      title={t('catalog.forTool.room')}
      storeKey="catalog"
      className="catalog-panel"
      testId="tool-catalog"
    >
      <button
        data-testid="add-room"
        aria-pressed={placing}
        onClick={() =>
          useProjectStore.setState({ placementTool: placing ? null : 'room', selection: null })
        }
      >
        {t(placing ? 'hint.finishRoom' : 'hint.addRoom')}
      </button>
      <RoomList />
    </Panel>
  );
}

export function ServiceCatalog({ area }: { area: Profession }) {
  const { t } = useTranslation();
  const { settings, tool, updateSettings, setTool, select } = useProjectStore();
  return (
    <Panel title={t(`area.${area}`)} className="catalog-panel" testId="service-catalog">
      {UNIT_KINDS.filter((k) => unitProfession(k) === area).map((k) => (
        <button
          type="button"
          key={k}
          className="service-choice"
          aria-pressed={tool === 'service' && settings.unitKind === k}
          onClick={() => {
            select(null);
            updateSettings({ unitKind: k });
            setTool('service');
          }}
        >
          {t(`services.kind.${k}`)}
        </button>
      ))}
    </Panel>
  );
}
