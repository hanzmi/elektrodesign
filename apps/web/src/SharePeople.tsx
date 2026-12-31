import { type Access, type AccessRights, SHARE_PARTS, fixRights } from '@ed/core';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccess } from './access';
import { copiesOf } from './autosave';
import type { DocumentData } from './db';
import { type Person, waitingForLink } from './share';
import {
  acceptInvite,
  changeRights,
  dropPerson,
  forgetShare,
  invitePerson,
  leaveShare,
  loadPeople,
  startShare,
  stopShare,
  syncNow,
  useShare,
} from './shareState';
import { useProjectStore } from './store';
import { Action, Notice } from './ui/controls';

const time = (ms: number | string) =>
  new Date(ms).toLocaleString('cs-CZ', { dateStyle: 'medium', timeStyle: 'short' });
/** Výchozí práva: řemeslník na stavbě. */
const CREW: AccessRights = { plan: 'read', records: 'write', money: 'none', admin: false };

/** Sdílení otevřené stavby: lidé, jejich práva a pozvánky (Domů → Moje stavby). */
export function SharePeople() {
  const { t } = useTranslation();
  const { share, people, busy, news, problem, conflicts, link } = useShare();
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const projectId = useProjectStore((s) => s.project.id);
  const [copies, setCopies] = useState(0);
  useEffect(() => {
    let on = true;
    void copiesOf(projectId).then(
      (keys) => on && setCopies(keys.length),
      () => undefined,
    );
    return () => {
      on = false;
    };
  }, [projectId]);
  const room = share?.room;
  useEffect(() => {
    if (room) void loadPeople();
  }, [room]);
  const admin = !!share?.rights.admin;
  const me = people.find((p) => p.me);
  return (
    <div className="share-people" data-mcp-private="">
      {!share && (
        <form
          className="share-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void startShare(name);
          }}
        >
          <label>
            {t('share.myName')}
            <input
              value={name}
              maxLength={100}
              data-testid="share-name"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <Action
            type="submit"
            busy={busy}
            reason={name.trim() ? undefined : t('share.nameNeeded')}
            data-testid="share-start"
          >
            {t('share.start')}
          </Action>
        </form>
      )}
      {share && (
        <>
          <div className="home-actions">
            <Action
              kind={news.length ? 'primary' : 'secondary'}
              busy={busy}
              data-testid="share-sync"
              onClick={() => {
                if (!copies || window.confirm(t('share.copyAsk'))) void syncNow();
              }}
            >
              {t(news.length ? 'share.load' : 'share.sync')}
            </Action>
            {admin && (
              <Action
                aria-expanded={adding}
                data-testid="share-add"
                onClick={() => setAdding(!adding)}
              >
                {t('share.add')}
              </Action>
            )}
            {me && (
              <Action
                busy={busy}
                data-testid="share-device"
                onClick={() => void invitePerson({ ...me, me: true })}
              >
                {t('share.device')}
              </Action>
            )}
            <Action
              kind="danger"
              busy={busy}
              data-testid="share-stop"
              onClick={() => {
                if (window.confirm(t(admin ? 'share.stopAsk' : 'share.leaveAsk')))
                  void (admin ? stopShare() : leaveShare());
              }}
            >
              {t(admin ? 'share.stop' : 'share.leave')}
            </Action>
          </div>
          {share.syncedAt && (
            <small data-testid="share-time">
              {t('share.syncedAt', { at: time(share.syncedAt) })}
            </small>
          )}
          {adding && admin && <NewPerson done={() => setAdding(false)} />}
          {link && <InviteLink key={link.url} {...link} />}
          <ul className="share-list" aria-label={t('share.people')}>
            {people.map((p) => (
              <PersonRow key={p.id} person={p} admin={admin} />
            ))}
          </ul>
          {waitingForLink(share) && <Notice kind="info">{t('share.needLink')}</Notice>}
          {copies > 0 && <Notice kind="warning">{t('share.copies')}</Notice>}
        </>
      )}
      {conflicts.length > 0 && (
        <Notice kind="info">{t('share.conflicts', { count: conflicts.length })}</Notice>
      )}
      {problem && (
        <Notice kind="error">
          {t(`share.problem.${problem}`)}{' '}
          {(problem === 'gone' || problem === 'removed') && share && (
            <Action small onClick={() => void forgetShare()}>
              {t('share.forget')}
            </Action>
          )}
        </Notice>
      )}
    </div>
  );
}

function NewPerson({ done }: { done: () => void }) {
  const { t } = useTranslation();
  const busy = useShare((s) => s.busy);
  const [name, setName] = useState('');
  const [rights, setRights] = useState(CREW);
  return (
    <form
      className="share-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) void invitePerson({ name, rights }).then(done);
      }}
    >
      <label>
        {t('share.name')}
        <input
          value={name}
          maxLength={100}
          data-testid="share-new-name"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <Rights value={rights} onChange={setRights} />
      <Action
        type="submit"
        kind="primary"
        busy={busy}
        reason={name.trim() ? undefined : t('share.nameNeeded')}
        data-testid="share-invite"
      >
        {t('share.invite')}
      </Action>
    </form>
  );
}

const CHOICES: Record<(typeof SHARE_PARTS)[number], readonly Access[]> = {
  plan: ['read', 'write'],
  records: ['none', 'read', 'write'],
  money: ['none', 'read', 'write'],
};
function Rights({
  value,
  onChange,
}: {
  value: AccessRights;
  onChange: (rights: AccessRights) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {SHARE_PARTS.map((part) => (
        <label key={part}>
          {t(`share.part.${part}`)}
          <select
            value={value[part]}
            disabled={value.admin}
            data-testid={`share-right-${part}`}
            onChange={(e) =>
              onChange(
                fixRights({
                  ...value,
                  [part]: e.target.value,
                  // bez záznamů nejdou zobrazit ani peníze
                  ...(part === 'records' && e.target.value === 'none' && { money: 'none' }),
                }),
              )
            }
          >
            {CHOICES[part].map((k) => (
              <option key={k} value={k}>
                {t(`share.access.${k}`)}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label className="share-check">
        <input
          type="checkbox"
          checked={value.admin}
          data-testid="share-right-admin"
          onChange={(e) =>
            onChange(e.target.checked ? fixRights({ ...value, admin: true }) : { ...CREW })
          }
        />
        {t('share.admin')}
      </label>
    </>
  );
}

function PersonRow({ person, admin }: { person: Person; admin: boolean }) {
  const { t } = useTranslation();
  const busy = useShare((s) => s.busy);
  const [draft, setDraft] = useState<AccessRights | null>(null);
  const { rights, seen, invitedUntil } = person;
  return (
    <li data-testid="share-person">
      <div>
        <strong>{person.me ? t('share.me', { name: person.name }) : person.name}</strong>
        <small>
          {rights.admin
            ? t('share.isAdmin')
            : SHARE_PARTS.map(
                (p) => `${t(`share.part.${p}`)}: ${t(`share.access.${rights[p]}`)}`,
              ).join(' · ')}
        </small>
        <small>
          {[
            seen !== null && t('share.seen', { at: time(seen) }),
            invitedUntil !== null && t('share.invitedUntil', { at: time(invitedUntil) }),
            seen === null && invitedUntil === null && t('share.expired'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </div>
      {admin && !person.me && (
        <div className="share-actions">
          <Action
            small
            aria-expanded={!!draft}
            onClick={() => setDraft(draft ? null : { ...rights })}
          >
            {t('share.rights')}
          </Action>
          <Action small busy={busy} onClick={() => void invitePerson(person)}>
            {t('share.newLink')}
          </Action>
          <Action
            small
            kind="danger"
            busy={busy}
            onClick={() => {
              if (window.confirm(t('share.removeAsk', { name: person.name })))
                void dropPerson(person.id);
            }}
          >
            {t('share.remove')}
          </Action>
        </div>
      )}
      {draft && (
        <form
          className="share-form"
          onSubmit={(e) => {
            e.preventDefault();
            void changeRights(person, draft).then(() => setDraft(null));
          }}
        >
          <Rights value={draft} onChange={setDraft} />
          <Action type="submit" kind="primary" busy={busy}>
            {t('share.saveRights')}
          </Action>
        </form>
      )}
    </li>
  );
}

function InviteLink({ url, name, me }: { url: string; name: string; me: boolean }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="share-link">
      <Qr text={url} />
      <div>
        <strong>{me ? t('share.linkMine') : t('share.linkFor', { name })}</strong>
        <p>{t('share.linkHint')}</p>
        <input
          readOnly
          aria-label={t('share.link')}
          data-testid="share-link"
          value={url}
          onFocus={(e) => e.target.select()}
        />
        <div className="share-actions">
          <Action
            onClick={() =>
              void navigator.clipboard.writeText(url).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
          >
            {t(copied ? 'share.copied' : 'share.copy')}
          </Action>
          <Action data-testid="share-hide" onClick={() => useShare.setState({ link: null })}>
            {t('share.hide')}
          </Action>
        </div>
      </div>
    </div>
  );
}

/** Odkaz jako QR kód; kreslí se v prohlížeči, nikam se neposílá. */
function Qr({ text }: { text: string }) {
  const { t } = useTranslation();
  const [cells, setCells] = useState<boolean[][] | null>(null);
  useEffect(() => {
    let on = true;
    void import('@ed/io/report').then(
      (m) => on && setCells(m.qrMatrix(text)),
      () => undefined,
    );
    return () => {
      on = false;
    };
  }, [text]);
  if (!cells) return null;
  const n = cells.length + 8;
  return (
    <svg role="img" aria-label={t('share.qr')} viewBox={`-4 -4 ${n} ${n}`} data-testid="share-qr">
      <rect x={-4} y={-4} width={n} height={n} fill="#fff" />
      <path
        d={cells
          .flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : [])))
          .join('')}
        fill="#000"
        shapeRendering="crispEdges"
      />
    </svg>
  );
}

/** Pruh nad stavbou: pozvánka z odkazu, nebo změny od ostatních. */
export function ShareBar({
  disabled,
  open,
}: {
  disabled: boolean;
  open: (doc: DocumentData | string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const { invited, news, people, busy, problem } = useShare();
  const refused = useAccess((s) => s.refused);
  const bad = problem === 'bad';
  if (refused && !invited)
    return (
      <div className="share-bar" role="alert" data-testid="share-refused">
        <span>{refused}</span>
        <Action onClick={() => useAccess.setState({ refused: null })}>{t('share.close')}</Action>
      </div>
    );
  if (!invited && !news.length && !bad) return null;
  const changes = news.map(({ part, by }) => {
    const who = people.find((p) => p.id === by);
    const what = t(`share.part.${part}`);
    return who ? t('share.changedBy', { what, who: who.name }) : what;
  });
  return (
    <div className="share-bar" role="status" data-testid="share-bar" data-mcp-private="">
      <span>
        {invited ? t('share.invited') : !bad && t('share.news', { what: changes.join(', ') })}
        {problem && <strong> {t(`share.problem.${problem}`)}</strong>}
      </span>
      {!bad && (
        <Action
          kind="primary"
          busy={busy}
          disabled={disabled}
          data-testid="share-accept"
          onClick={() => void (invited ? acceptInvite(open) : syncNow())}
        >
          {t(invited ? 'share.open' : 'share.load')}
        </Action>
      )}
      <Action
        onClick={() =>
          useShare.setState({ problem: null, ...(invited ? { invited: null } : { news: [] }) })
        }
      >
        {t(bad ? 'share.close' : 'share.later')}
      </Action>
    </div>
  );
}
