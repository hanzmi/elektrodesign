import { drawRoute } from '../navigate';
import { useEnabled } from '../professions';
import { Logo } from '../ui/Logo';
import { EditRegular, DocumentArrowUpRegular, FolderOpenRegular } from '@fluentui/react-icons';
import { addRoom, roomCandidates, floorRooms } from '@ed/geometry';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore, type Tool } from '../store';

export function ProjectGuide({ simple }: { simple: boolean }) {
  const { t } = useTranslation();
  const {
    project: p,
    floorId,
    tool,
    selection,
    multi,
    setTool,
    setProposalOpen,
    setMainView,
    setFindingsOpen,
    batch,
    select,
  } = useProjectStore();
  const building = useEnabled('plan');
  const wiring = useEnabled('wiring');
  const visible = !selection && !multi.length && ['select', 'wall', 'room'].includes(tool);
  const candidates = useMemo(() => {
    if (!floorId || !visible) return [];
    return roomCandidates(p, floorId);
  }, [p, floorId, visible]);
  if (!floorId || !visible) return null;
  const draw = (next: Tool) => {
    select(null);
    setTool(next);
  };
  return (
    <>
      {building && candidates.length > 0 && (
        <section className="start-guide" data-testid="room-offer">
          <span>{t('guide.detected')}</span>
          <h3>
            {candidates.length === 1
              ? t('guide.single', {
                  area: candidates[0]!.area.toLocaleString('cs-CZ', { maximumFractionDigits: 2 }),
                })
              : t('guide.multiple', { n: candidates.length })}
          </h3>
          <p>{t('guide.roomHint')}</p>
          <button
            className="primary"
            data-testid="guide-rooms"
            onClick={() => {
              const label =
                candidates.length === 1
                  ? t('guide.createOne')
                  : t('guide.create', { n: candidates.length });
              batch(
                candidates.map(({ seed }) =>
                  addRoom({ floorId, boundary: { kind: 'auto', seed } }),
                ),
                label,
              );
              const created = Object.values(useProjectStore.getState().project.rooms).find(
                (r) => !p.rooms[r.id],
              );
              if (created) {
                draw('select');
                select({ kind: 'room', id: created.id });
              }
            }}
          >
            {candidates.length === 1
              ? t('guide.createOne')
              : t('guide.create', { n: candidates.length })}
          </button>
        </section>
      )}
      {simple &&
        wiring &&
        tool === 'select' &&
        !candidates.length &&
        Object.values(p.rooms).some((r) => r.floorId === floorId) && (
          <section className="start-guide">
            <h3>{t('setup.next')}</h3>
            <p>{t('setup.ready')}</p>
            <button className="primary" onClick={() => draw('device')}>
              {t('setup.place')}
            </button>
          </section>
        )}
      {!simple && tool === 'select' && (
        <section className="steps">
          <h3>{t('guide.steps')}</h3>
          {(
            [
              ['walls', Object.keys(p.walls).length, () => draw('wall')],
              ['rooms', Object.keys(p.rooms).length, () => draw('room')],
              ['devices', Object.keys(p.devices).length, () => draw('device')],
              ['wire', Object.keys(p.connections).length, () => setProposalOpen(true)],
              ['routes', Object.keys(p.routes).length, () => drawRoute()],
              ['panel', Object.keys(p.panels).length, () => setMainView('panel')],
              ['check', null, () => setFindingsOpen(true)],
            ] as const
          )
            .filter(
              ([key]) => key === 'check' || (['walls', 'rooms'].includes(key) ? building : wiring),
            )
            .map(([key, n, go], i) => (
              <button key={key} onClick={go}>
                <span>{i + 1}</span>
                {t('guide.' + key)}
                <b>{n ?? '→'}</b>
              </button>
            ))}
        </section>
      )}
    </>
  );
}

export function Welcome({ onOpen, wizard }: { onOpen: () => void; wizard: () => void }) {
  const { t } = useTranslation();
  const building = useEnabled('plan');
  const { project: p, tool, selection, setImportOpen, setTool, setWallDrawing } = useProjectStore();
  if (
    !building ||
    tool !== 'select' ||
    selection ||
    p.floorOrder.length !== 1 ||
    p.floors[p.floorOrder[0]!]?.underlay ||
    [
      p.equipment,
      p.protectionZones,
      p.walls,
      p.devices,
      p.rooms,
      p.routeNodes,
      p.panels,
      p.wallNodes,
    ].some((items) => Object.keys(items).length)
  )
    return null;
  return (
    <section className="start-guide welcome" data-testid="start-guide">
      <Logo height={40} />
      <span>{t('guide.start')}</span>
      <h2>{t('guide.how')}</h2>
      <button className="primary" onClick={wizard}>
        {t('setup.wizard')}
      </button>
      <button
        data-testid="guide-draw"
        onClick={() => {
          setTool('wall');
          setWallDrawing(true);
        }}
      >
        <EditRegular />
        {t('guide.draw')}
      </button>
      <button onClick={() => setImportOpen(true)}>
        <DocumentArrowUpRegular />
        {t('guide.import')}
      </button>
      <button onClick={onOpen}>
        <FolderOpenRegular />
        {t('guide.open')}
      </button>
    </section>
  );
}

export function RoomList() {
  const { t } = useTranslation();
  const { project, floorId, selection, select, requestFocus, requestFit } = useProjectStore();
  const rooms = useMemo(
    () => (floorId ? floorRooms(project, floorId, t('room.unnamed')) : []),
    [project, floorId, t],
  );
  if (!rooms.length) return null;
  return (
    <section className="guide-room-list">
      <h3>{t('guide.rooms')}</h3>
      {rooms.map(({ id, label, polygon, areaM2 }) => (
        <button
          key={id}
          aria-pressed={selection?.kind === 'room' && selection.id === id}
          onClick={() => {
            select({ kind: 'room', id });
            if (polygon) requestFocus(polygon);
          }}
        >
          <span>{label}</span>
          <strong>
            {areaM2 === null
              ? '—'
              : areaM2.toLocaleString('cs-CZ', { maximumFractionDigits: 2 }) + ' m²'}
          </strong>
        </button>
      ))}
      <button
        onClick={() => {
          select(null);
          requestFit();
        }}
      >
        {t('setup.fit')}
      </button>
    </section>
  );
}
