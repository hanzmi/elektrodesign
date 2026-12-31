import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { copiesOf } from './autosave';
import type { DocumentData } from './db';
import { shareLink } from './share';
import { acceptInvite, forgetShare, startShare, stopShare, syncNow, useShare } from './shareState';
import { useProjectStore } from './store';
import { Action, Notice } from './ui/controls';

/** Zapnutí a správa přenosu otevřené stavby mezi zařízeními (Domů → Moje stavby). */
export function ShareDevices() {
  const { t } = useTranslation();
  const { share, busy, news, problem, conflicts } = useShare();
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const project = useProjectStore((s) => s.project);
  const [copies, setCopies] = useState(0);
  useEffect(() => {
    let on = true;
    void copiesOf(project.id).then(
      (keys) => on && setCopies(keys.length),
      () => undefined,
    );
    return () => {
      on = false;
    };
  }, [project.id]);
  const link = share && shareLink(location.origin, share.key);
  return (
    <div className="share-devices" data-mcp-private="">
      <div className="home-actions">
        {!share && (
          <Action
            busy={busy}
            data-testid="share-start"
            onClick={() => void startShare().then(() => setShown(true))}
          >
            {t('share.start')}
          </Action>
        )}
        {share && (
          <>
            <Action
              kind={news ? 'primary' : 'secondary'}
              busy={busy}
              data-testid="share-sync"
              onClick={() => {
                if (!copies || window.confirm(t('share.copyAsk'))) void syncNow();
              }}
            >
              {t(news ? 'share.load' : 'share.sync')}
            </Action>
            <Action aria-expanded={shown} data-testid="share-show" onClick={() => setShown(!shown)}>
              {t(shown ? 'share.hide' : 'share.show')}
            </Action>
            <Action
              kind="danger"
              busy={busy}
              data-testid="share-stop"
              onClick={() => {
                if (window.confirm(t('share.stopAsk'))) void stopShare();
              }}
            >
              {t('share.stop')}
            </Action>
          </>
        )}
      </div>
      {share?.syncedAt && (
        <small data-testid="share-time">
          {t('share.syncedAt', { at: new Date(share.syncedAt).toLocaleString('cs-CZ') })}
        </small>
      )}
      {share && shown && link && (
        <div className="share-link">
          <Qr text={link} />
          <div>
            <p>{t('share.linkHint')}</p>
            <input
              readOnly
              aria-label={t('share.link')}
              data-testid="share-link"
              value={link}
              onFocus={(e) => e.target.select()}
            />
            <Action
              onClick={() =>
                void navigator.clipboard.writeText(link).then(
                  () => setCopied(true),
                  () => setCopied(false),
                )
              }
            >
              {t(copied ? 'share.copied' : 'share.copy')}
            </Action>
          </div>
        </div>
      )}
      {share && copies > 0 && <Notice kind="warning">{t('share.copies')}</Notice>}
      {conflicts.length > 0 && (
        <Notice kind="info">{t('share.conflicts', { count: conflicts.length })}</Notice>
      )}
      {problem && (
        <Notice kind="error">
          {t(`share.problem.${problem}`)}{' '}
          {problem === 'gone' && (
            <Action small onClick={() => void forgetShare()}>
              {t('share.forget')}
            </Action>
          )}
        </Notice>
      )}
    </div>
  );
}

/** Odkaz jako QR kód; kreslí se v prohlížeči, nikam se neposílá. */
function Qr({ text }: { text: string }) {
  const { t } = useTranslation();
  const [cells, setCells] = useState<boolean[][] | null>(null);
  useEffect(() => {
    let on = true;
    void import('@ed/io/report').then((m) => on && setCells(m.qrMatrix(text)));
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

/** Pruh nad stavbou: pozvánka z odkazu, nebo změny z druhého zařízení. */
export function ShareBar({
  disabled,
  open,
}: {
  disabled: boolean;
  open: (doc: DocumentData | string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const { invited, news, busy, problem } = useShare();
  if (!invited && !news) return null;
  return (
    <div className="share-bar" role="status" data-testid="share-bar">
      <span>
        {t(invited ? 'share.invited' : 'share.news')}
        {problem && <strong> {t(`share.problem.${problem}`)}</strong>}
      </span>
      <Action
        kind="primary"
        busy={busy}
        disabled={disabled}
        data-testid="share-accept"
        onClick={() => void (invited ? acceptInvite(open) : syncNow())}
      >
        {t(invited ? 'share.open' : 'share.load')}
      </Action>
      <Action onClick={() => useShare.setState(invited ? { invited: null } : { news: false })}>
        {t('share.later')}
      </Action>
    </div>
  );
}
