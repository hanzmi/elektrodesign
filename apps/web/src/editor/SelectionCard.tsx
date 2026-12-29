import type { Id, Project, Room } from '@ed/core';
import { roomChoices, roomFinder } from '@ed/geometry';
import { ChevronDownRegular, ChevronRightRegular, LockClosedRegular } from '@fluentui/react-icons';
import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { remedy } from '../findingText';
import { type Subject, customOf, findingsOf } from '../selectionInfo';
import { inSideSheet } from '../objectActions';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { useFindingNav } from '../findingNav';
import { RelatedLinks } from './Related';
import { findingMessage } from './findingMessage';
import { useFindings, useRoutingOptions } from './routing';

/** Jednoduchý režim jen sbalí podrobnosti, pole i hodnoty jsou stejné. */
export const SimpleMode = createContext(false);

export type SectionId = 'place' | 'levels' | 'wiring' | 'params' | 'results' | 'advanced';
/** Ruční sbalení oddílu platí pro všechny objekty, zvlášť pro každý režim. */
const chosen = new Map<string, boolean>();

/** Oddíl vlastností. Sbalený zůstává v DOM, takže rozepsaná hodnota nezmizí. */
export function Section({ id, children }: { id: SectionId; children: ReactNode }) {
  const { t } = useTranslation();
  const simple = useContext(SimpleMode);
  const [, redraw] = useState(0);
  const bodyId = useId();
  const key = `${id}/${simple}`;
  const open = chosen.get(key) ?? !(simple && id === 'advanced');
  const root = useRef<HTMLElement>(null);
  // nález z Kontrol ukáže oddíl, ve kterém se opraví, a připraví první pole
  const asked = useFindingNav((s) => s.section === id);
  useEffect(() => {
    if (!asked) return;
    chosen.set(key, true);
    redraw((n) => n + 1);
    const frame = requestAnimationFrame(() => {
      useFindingNav.setState({ section: null });
      const el = root.current;
      if (!el) return;
      el.dataset.shown = '';
      el.scrollIntoView({ block: 'nearest' });
      const field = el.querySelector<HTMLElement>('.panel-body :is(input, select, button)');
      if (!inSideSheet()) (field ?? el).focus({ preventScroll: true });
      el.addEventListener('focusout', () => delete el.dataset.shown, { once: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [asked, key]);
  return (
    <section ref={root} className="selection-section" data-testid={`section-${id}`}>
      <h4>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => {
            chosen.set(key, !open);
            redraw((n) => n + 1);
          }}
        >
          {open ? <ChevronDownRegular aria-hidden /> : <ChevronRightRegular aria-hidden />}
          {t(`selection.section.${id}`)}
        </button>
      </h4>
      <div id={bodyId} className="panel-body" hidden={!open}>
        {children}
      </div>
    </section>
  );
}

/** „Zádveří · 1. podlaží“; mimo místnost jen podlaží. */
export function placeText(...parts: (string | null | undefined)[]) {
  return parts.filter(Boolean).join(' · ');
}
/** Název místnosti stejný jako v seznamech. */
export const roomName = (t: TFunction, p: Project, r: Room): string =>
  roomChoices(p, t('room.unnamed'), r.floorId).find((x) => x.id === r.id)?.label ?? '';
export function useDevicePlace(id: Id | undefined): string {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const d = id ? p.devices[id] : undefined;
  if (!d) return '';
  const at = roomFinder(p)(d.id);
  const room = at && p.rooms[at];
  return placeText(room ? roomName(t, p, room) : t('selection.noRoom'), p.floors[d.floorId]?.name);
}

export interface HeadProps {
  /** Druh objektu nad názvem; chybí, když je druh sám názvem. */
  kind?: string;
  title: string;
  /** Výrobek nebo hlavní rozměry. */
  detail?: ReactNode;
  place?: string;
  locked?: boolean | undefined;
  origin?: string | undefined;
  /** Čeká na přijetí v panelu Ke kontrole. */
  pending?: boolean;
  /** Další stav, například zapojení. */
  state?: ReactNode;
  actions?: ReactNode;
}

/** Společné záhlaví: název, označení, místo, stav, ruční odchylky, nálezy a akce. */
export function SelectionHead(props: HeadProps & { of: Subject }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const setFindingsOpen = useProjectStore((s) => s.setFindingsOpen);
  const all = useFindings();
  const { profile } = useRoutingOptions();
  const found = findingsOf(p, all, props.of);
  const custom = customOf(p, props.of);
  const ruleTitle = (id: string) => profile.rules.find((r) => r.id === id)?.title.cs ?? id;
  return (
    <header className="selection-head" data-testid="selection-head" data-detail tabIndex={-1}>
      {props.kind && <p className="selection-kind">{props.kind}</p>}
      <h3>{props.title}</h3>
      {props.detail}
      {props.place && (
        <p className="meta" data-testid="selection-place">
          {props.place}
        </p>
      )}
      {(props.origin || props.locked || props.pending) && (
        <p className="selection-chips">
          {props.locked && (
            <span className="ui-chip strong" title={t('selection.lockedHint')}>
              <LockClosedRegular aria-hidden /> {t('selection.locked')}
            </span>
          )}
          {props.pending && <span className="ui-chip">{t('selection.pending')}</span>}
          {props.origin && <span className="ui-chip">{t(`entity.origin.${props.origin}`)}</span>}
        </p>
      )}
      {props.locked && <p className="ui-hint">{t('selection.lockedHint')}</p>}
      {props.state}
      {custom.length > 0 && (
        <p className="meta" data-testid="selection-custom">
          {t('selection.customTitle')} {custom.map((c) => t(`selection.custom.${c}`)).join(', ')}
        </p>
      )}
      {found.length > 0 && (
        <div className="selection-findings" data-testid="selection-findings">
          <ul>
            {found.slice(0, 3).map((f, i) => (
              <li key={i} className={f.severity}>
                <strong>{t(`findings.severity_${f.severity}`)}</strong>{' '}
                {findingMessage(t, f, ruleTitle)}
                {remedy(f.code) && <small>{remedy(f.code)}</small>}
              </li>
            ))}
          </ul>
          <Action small kind="quiet" onClick={() => setFindingsOpen(true)}>
            {found.length > 3
              ? t('selection.moreFindings', { count: found.length })
              : t('selection.allFindings')}
          </Action>
        </div>
      )}
      {props.actions && <div className="selection-actions">{props.actions}</div>}
      {props.of && props.of.kind !== 'panelDevice' && <RelatedLinks />}
    </header>
  );
}

/** Vlastnosti vybraného objektu: společné záhlaví a pod ním oddíly. */
export function SelectionCard({
  testId = 'properties',
  children,
  ...head
}: HeadProps & { of: Subject; testId?: string; children: ReactNode }) {
  return (
    <section className="panel selection-card" data-testid={testId}>
      <SelectionHead {...head} />
      {children}
    </section>
  );
}

/** Nic není vybráno: co jde udělat. */
export function EmptySelection() {
  const { t } = useTranslation();
  return (
    <p className="ui-hint selection-empty" data-testid="selection-empty">
      {t('selection.empty')}
    </p>
  );
}
