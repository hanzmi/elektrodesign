import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Link,
  Spinner,
  Textarea,
  Tooltip,
} from '@fluentui/react-components';
import { BugRegular } from '@fluentui/react-icons';
import { toCanvas } from 'html-to-image';
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from './store';
import { Notice } from './ui/controls';

/** Prvky s touto třídou se do snímku nedostanou (tlačítko hlášení, překryv výběru). */
const IGNORE = 'bug-report-ignore';
/** Delší strana výřezu v px: větší se zmenší, ať je issue malé a rychle se nahraje. */
const MAX_SIDE = 1600;
/** Tah kratší než tohle bere jako klik = celé okno. */
const MIN_DRAG = 8;

type Rect = { x: number; y: number; w: number; h: number };
type Phase =
  | { kind: 'idle' }
  | { kind: 'capturing' }
  | { kind: 'select'; shot: HTMLCanvasElement }
  | { kind: 'describe'; image: string }
  | { kind: 'sending'; image: string }
  | { kind: 'done'; url: string; number: number }
  | { kind: 'error'; image: string; message: string };

const norm = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y),
});

/** Výřez snímku (v CSS px okna) do PNG; snímek má rozlišení × devicePixelRatio. */
function crop(shot: HTMLCanvasElement, r: Rect): string {
  const k = shot.width / window.innerWidth;
  const sw = Math.max(1, Math.round(r.w * k));
  const sh = Math.max(1, Math.round(r.h * k));
  const f = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const out = document.createElement('canvas');
  out.width = Math.round(sw * f);
  out.height = Math.round(sh * f);
  out
    .getContext('2d')!
    .drawImage(shot, Math.round(r.x * k), Math.round(r.y * k), sw, sh, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

/**
 * Hlášení chyby: tlačítko v liště vyfotí okno, uživatel tažením vybere oblast, napíše popisek
 * a odešle – Worker z toho založí veřejné GitHub issue (popisek + kontext aplikace). Snímek může
 * ukazovat půdorys domu, proto se přiloží jen po zaškrtnutí souhlasu.
 */
export function BugReport() {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [text, setText] = useState('');
  const [attach, setAttach] = useState(false);

  const start = async () => {
    setPhase({ kind: 'capturing' });
    try {
      const shot = await toCanvas(document.body, {
        pixelRatio: window.devicePixelRatio || 1,
        width: window.innerWidth,
        height: window.innerHeight,
        filter: (n) => !(n instanceof HTMLElement && n.classList.contains(IGNORE)),
      });
      setPhase({ kind: 'select', shot });
    } catch {
      setPhase({ kind: 'idle' });
    }
  };

  const close = () => {
    setPhase({ kind: 'idle' });
    setText('');
    setAttach(false);
  };

  /** Srozumitelný důvod, proč se hlášení neodeslalo. */
  const errorText = (status: number, data: { error?: string; status?: number }) => {
    if (status === 404) return t('bug.noServer');
    if (status === 503 && data.error === 'not-configured') return t('bug.noToken');
    if (status === 502)
      return t('bug.github', { step: data.error ?? '?', status: data.status ?? '?' });
    return t('bug.failedStatus', { status });
  };

  const send = async (image: string) => {
    setPhase({ kind: 'sending', image });
    const s = useProjectStore.getState();
    const floor = s.floorId ? s.project.floors[s.floorId] : undefined;
    try {
      const res = await fetch('/api/bug-report', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          description: text.trim(),
          ...(attach && {
            image: image.replace(/^data:image\/png;base64,/, ''),
            publicImage: true,
          }),
          context: {
            url: location.href,
            userAgent: navigator.userAgent,
            viewport: `${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}`,
            view: s.mainView,
            tool: s.tool,
            floor: floor?.name ?? null,
            counts: {
              walls: Object.keys(s.project.walls).length,
              rooms: Object.keys(s.project.rooms).length,
              devices: Object.keys(s.project.devices).length,
            },
          },
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        number?: number;
        error?: string;
        status?: number;
      };
      if (!res.ok || !data.url) {
        setPhase({ kind: 'error', image, message: errorText(res.status, data) });
        return;
      }
      setPhase({ kind: 'done', url: data.url, number: data.number ?? 0 });
      setText('');
      setAttach(false);
    } catch {
      setPhase({ kind: 'error', image, message: t('bug.offline') });
    }
  };

  const image =
    phase.kind === 'describe' || phase.kind === 'sending' || phase.kind === 'error'
      ? phase.image
      : null;

  return (
    <>
      <Tooltip content={t('bug.button')} relationship="label">
        <Button
          appearance="transparent"
          className={`titlebar-btn ${IGNORE}`}
          icon={phase.kind === 'capturing' ? <Spinner size="tiny" /> : <BugRegular />}
          data-testid="bug-report"
          disabled={phase.kind !== 'idle' && phase.kind !== 'done'}
          onClick={start}
        />
      </Tooltip>
      {phase.kind === 'select' && (
        <SelectArea
          shot={phase.shot}
          onCancel={close}
          onPick={(r) => setPhase({ kind: 'describe', image: crop(phase.shot, r) })}
        />
      )}
      <Dialog
        open={image !== null || phase.kind === 'done'}
        onOpenChange={(_, d) => !d.open && phase.kind !== 'sending' && close()}
      >
        <DialogSurface className={`bug-dialog ${IGNORE}`} data-testid="bug-dialog">
          <DialogBody>
            <DialogTitle>{t('bug.title')}</DialogTitle>
            <DialogContent>
              {phase.kind === 'done' ? (
                <p role="status">
                  {t('bug.sent', { number: phase.number })}{' '}
                  <Link href={phase.url} target="_blank" rel="noreferrer">
                    {t('bug.open')}
                  </Link>
                </p>
              ) : (
                <>
                  {image && <img className="bug-preview" src={image} alt={t('bug.preview')} />}
                  <Field label={t('bug.description')} required>
                    <Textarea
                      value={text}
                      onChange={(_, d) => setText(d.value)}
                      placeholder={t('bug.placeholder')}
                      resize="vertical"
                      rows={4}
                      data-testid="bug-text"
                      autoFocus
                    />
                  </Field>
                  <Notice kind="warning" data-testid="bug-public">
                    {t('bug.publicWarning')}
                  </Notice>
                  <Checkbox
                    checked={attach}
                    onChange={(_, d) => setAttach(d.checked === true)}
                    disabled={phase.kind === 'sending'}
                    label={t('bug.attach')}
                    data-testid="bug-attach"
                  />
                  {phase.kind === 'error' && (
                    <p role="alert" className="error">
                      {phase.message}{' '}
                      <Link
                        href={phase.image}
                        download={`hlaseni-chyby-${new Date().toISOString().slice(0, 10)}.png`}
                        data-testid="bug-download"
                      >
                        {t('bug.download')}
                      </Link>
                    </p>
                  )}
                </>
              )}
            </DialogContent>
            <DialogActions>
              {phase.kind === 'done' ? (
                <Button appearance="primary" onClick={close}>
                  {t('bug.close')}
                </Button>
              ) : (
                <>
                  <Button onClick={close} disabled={phase.kind === 'sending'}>
                    {t('bug.cancel')}
                  </Button>
                  <Button
                    appearance="primary"
                    data-testid="bug-send"
                    disabled={!text.trim() || phase.kind === 'sending'}
                    icon={phase.kind === 'sending' ? <Spinner size="tiny" /> : null}
                    onClick={() => image && send(image)}
                  >
                    {t('bug.send')}
                  </Button>
                </>
              )}
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}

/** Překryv přes celé okno se zmraženým snímkem: tažením se vybere oblast, Esc zruší. */
function SelectArea(props: {
  shot: HTMLCanvasElement;
  onPick: (r: Rect) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const url = useRef(props.shot.toDataURL('image/png'));
  const { onCancel } = props;
  useEffect(() => {
    // v zachytávací fázi: Esc nesmí dostat editor ani tooltip tlačítka (ten ho zastaví)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel]);
  const at = (e: ReactPointerEvent) => ({ x: e.clientX, y: e.clientY });
  return (
    <div
      className={`bug-select ${IGNORE}`}
      data-testid="bug-select"
      style={{ backgroundImage: `url(${url.current})` }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setFrom(at(e));
        setRect(null);
      }}
      onPointerMove={(e) => from && setRect(norm(from, at(e)))}
      onPointerUp={(e) => {
        if (!from) return;
        const r = norm(from, at(e));
        setFrom(null);
        props.onPick(
          r.w < MIN_DRAG || r.h < MIN_DRAG
            ? { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight }
            : r,
        );
      }}
    >
      {rect ? (
        <div
          className="bug-rect"
          style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
        />
      ) : (
        <div className="bug-shade" />
      )}
      <div className="bug-hint">{t('bug.selectHint')}</div>
    </div>
  );
}
