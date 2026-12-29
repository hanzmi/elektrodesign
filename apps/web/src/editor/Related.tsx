import { roomChoices } from '@ed/geometry';
import { ArrowLeftRegular } from '@fluentui/react-icons';
import { lazy, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import {
  type Related,
  openRelated,
  relatedOf,
  returnToArea,
  returnToPlan,
  returnToView,
  useNavStore,
} from '../navigate';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { Window } from '../ui/window';
import { LazyPart } from './LazyPart';
import './lighting.css';

const Rooms = lazy(() => import('./Lighting').then((m) => ({ default: m.Rooms })));

/** Jedním klikem do modulu, který k výběru patří. */
export function RelatedLinks() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const selection = useProjectStore((s) => s.selection);
  const { byCode } = useCatalog();
  const links = useMemo(
    () => relatedOf(p, selection, (code) => byCode.get(code)),
    [p, selection, byCode],
  );
  if (!links.length) return null;
  const several = links.filter((l) => l.kind === 'lighting').length > 1;
  const label = (r: Related) => {
    if (r.kind === 'lighting' && several)
      return t('related.lightingOf', {
        room: roomChoices(p, t('room.unnamed'), r.floorId).find((x) => x.id === r.roomId)?.label,
      });
    if (r.kind === 'circuit')
      return t('related.circuit', { label: p.panelDevices[r.panelDeviceId]?.label ?? '' });
    if (r.kind === 'panel') return t('related.panel', { label: p.panels[r.panelId]?.label ?? '' });
    if (r.kind === 'port')
      return t('related.port', { label: p.rackDevices[r.rackDeviceId]?.label ?? '' });
    return t(`related.${r.kind}`);
  };
  return (
    <nav className="related" aria-label={t('related.title')} data-testid="related">
      {links.map((r, i) => (
        <Action
          key={i}
          small
          kind="quiet"
          data-testid={`related-${r.kind}`}
          onClick={() => openRelated(r)}
        >
          {label(r)}
        </Action>
      ))}
    </nav>
  );
}

function BackToArea({ kind }: { kind: 'budget' | 'site' | 'search' }) {
  const { t } = useTranslation();
  return (
    <div className="back-bar">
      <Action
        small
        kind="quiet"
        icon={<ArrowLeftRegular aria-hidden />}
        data-testid="back-to-area"
        onClick={returnToArea}
      >
        {t(`related.backArea.${kind}`)}
      </Action>
    </div>
  );
}

/** Návrat do výkresu. Zpět a Vpřed v záhlaví dál vracejí jen změny projektu. */
export function BackBar() {
  const { t } = useTranslation();
  const origin = useNavStore((s) => s.origin);
  const area = useNavStore((s) => s.backTo);
  if (area) return <BackToArea kind={area.kind} />;
  if (!origin) return null;
  return (
    <div className="back-bar">
      <Action
        small
        kind="quiet"
        icon={<ArrowLeftRegular aria-hidden />}
        data-testid="back-to-plan"
        onClick={returnToPlan}
      >
        {t('related.back')}
      </Action>
    </div>
  );
}

/** Z výkresu zpět do pohledu, který na vybraný objekt ukázal. */
export function BackToView() {
  const { t } = useTranslation();
  const from = useNavStore((s) => s.fromView);
  const area = useNavStore((s) => s.backTo);
  if (area) return <BackToArea kind={area.kind} />;
  if (!from) return null;
  return (
    <div className="back-bar">
      <Action
        small
        kind="quiet"
        icon={<ArrowLeftRegular aria-hidden />}
        data-testid="back-to-view"
        onClick={returnToView}
      >
        {t('related.backTo', { view: t(`view.${from.view}`) })}
      </Action>
    </div>
  );
}

/** Jak dlouho čekat, než se cílový pohled načte. */
const WAIT_MS = 5000;

/** Ukáže v cílovém pohledu řádek, kvůli kterému se tam přešlo. */
export function useTargetRow() {
  const target = useNavStore((s) => s.target);
  const view = useProjectStore((s) => s.mainView);
  useEffect(() => {
    if (!target || view === 'plan') return;
    const until = performance.now() + WAIT_MS;
    let frame = 0;
    const look = () => {
      const row = document.querySelector<HTMLElement>(
        `.main-area [data-entity~="${CSS.escape(target)}"]`,
      );
      if (row) {
        row.dataset.shown = '';
        row.tabIndex = -1;
        row.scrollIntoView({ block: 'center' });
        row.focus({ preventScroll: true });
      } else if (performance.now() < until) frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [target, view]);
}

/** Okno modelu osvětlení; otevírá ho lišta i vybraný objekt. */
export function LightingWindow() {
  const { t } = useTranslation();
  const at = useNavStore((s) => s.lighting);
  const close = () => useNavStore.getState().setLighting(null);
  const known = useProjectStore((s) => !!at && !!s.project.floors[at.floorId]);
  if (!at || !known) return null;
  return createPortal(
    <Window className="lux" label={t('related.lightingWindow')} kind="live" onClose={close}>
      <LazyPart>
        <Rooms floor={at.floorId} roomId={at.roomId} deviceId={at.deviceId} />
      </LazyPart>
    </Window>,
    document.body,
  );
}
