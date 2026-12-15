import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { loadPdfTools } from '../import/pdf-lazy';
import type { PdfRegion, renderPdfPage } from '../import/pdf';
import type { InvoiceHints } from '@ed/import';

const keys = ['supplier', 'number', 'date', 'amount'] as const;
type Key = (typeof keys)[number];
type Page = Awaited<ReturnType<typeof renderPdfPage>>;

function normalize(key: Key, raw: string) {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (key === 'supplier') return text.replace(/^(dodavatel|prodávající)\s*:\s*/i, '');
  if (key === 'number')
    return text.replace(
      /^(?:faktura|číslo (?:faktury|dokladu)|prodejka(?: za hotové)?|daňový doklad)(?:\s+č\.?)?\s*:?\s*/i,
      '',
    );
  if (key === 'date') {
    const d = text.match(/(\d{1,2})\s*[./]\s*(\d{1,2})\s*[./]\s*(\d{4})/);
    return d
      ? d[3] + '-' + d[2]!.padStart(2, '0') + '-' + d[1]!.padStart(2, '0')
      : (text.match(/\d{4}-\d\d-\d\d/)?.[0] ?? '');
  }
  const value = text
    .replace(/^(?:celkem(?: k úhradě)?|částka|k úhradě)\s*:?\s*/i, '')
    .replace(/^(Kč|CZK)\s*|\s*(Kč|CZK)$/gi, '')
    .replace(/(?<=\d)\.(?=\d{3}(?:[.,]|$))/g, '')
    .replace(/,-$/, '');
  return /^(?:\d{1,3}(?: \d{3})+|\d+)(?:[,.]\d{1,2})?$/.test(value)
    ? value.replace(/ /g, '').replace('.', ',')
    : '';
}

export function InvoicePicker({
  bytes,
  initial,
  close,
}: {
  bytes: Uint8Array;
  initial: InvoiceHints;
  close: (changes?: InvoiceHints) => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [active, activate] = useState<Key>(keys.find((key) => !initial[key]) ?? 'supplier');
  const [draft, setDraft] = useState(initial);
  const [num, pageTo] = useState(1);
  const [page, setPage] = useState<Page>();
  const [zoom, setZoom] = useState(100);
  const [rect, mark] = useState<PdfRegion>();
  const [busy, reading] = useState(false);
  const [message, say] = useState('');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    let live = true;
    setPage(undefined);
    mark(undefined);
    say('Načítám stránku…');
    loadPdfTools()
      .then((m) => m.renderPdfPage(bytes, num, 2800, true))
      .then((p) => {
        if (!live) return;
        const c = view.current!;
        c.width = p.canvas.width;
        c.height = p.canvas.height;
        c.getContext('2d')!.drawImage(p.canvas, 0, 0);
        c.parentElement!.parentElement!.scrollTop = 0;
        setPage(p);
        say(
          p.boxes.length
            ? 'Klikněte na údaj nebo jej označte tažením.'
            : 'Na skenu označte údaj tažením myši.',
        );
      })
      .catch(() => {
        if (live) say('Náhled se nepodařilo otevřít. Údaje můžete zadat ručně.');
      });
    return () => {
      live = false;
    };
  }, [bytes, num]);
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget,
      b = c.getBoundingClientRect();
    return {
      x: Math.min(c.width, Math.max(0, ((e.clientX - b.left) * c.width) / b.width)),
      y: Math.min(c.height, Math.max(0, ((e.clientY - b.top) * c.height) / b.height)),
    };
  }
  function area(e: PointerEvent<HTMLCanvasElement>) {
    const a = start.current!,
      b = point(e);
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    };
  }
  async function pick(e: PointerEvent<HTMLCanvasElement>) {
    if (!page || !start.current || busy) return;
    const region = area(e);
    start.current = null;
    const click = region.w < 10 && region.h < 10;
    const hits = page.boxes.filter((b) =>
      click
        ? region.x >= b.x && region.x <= b.x + b.w && region.y >= b.y && region.y <= b.y + b.h
        : b.x + b.w * 0.5 >= region.x &&
          b.x + b.w * 0.5 <= region.x + region.w &&
          b.y + b.h * 0.5 >= region.y &&
          b.y + b.h * 0.5 <= region.y + region.h,
    );
    if (click && !hits.length) {
      mark(undefined);
      say('Označte celý údaj tažením od levého horního rohu.');
      return;
    }
    mark(click ? hits[0] : region);
    let text = hits.map((b) => b.text).join(' ');
    if (!text && region.w >= 10 && region.h >= 8) {
      const crop = document.createElement('canvas');
      crop.width = Math.ceil(region.w) + 24;
      crop.height = Math.ceil(region.h) + 24;
      const ctx = crop.getContext('2d')!;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, crop.width, crop.height);
      ctx.drawImage(
        page.canvas,
        region.x,
        region.y,
        region.w,
        region.h,
        12,
        12,
        region.w,
        region.h,
      );
      reading(true);
      say('Čtu označenou oblast…');
      try {
        text = await (await import('../import/scan')).readSelection(crop);
      } catch {
        say('Oblast se nepodařilo přečíst. Zkuste jiný výběr.');
        return;
      } finally {
        reading(false);
      }
    }
    const value = normalize(active, text);
    if (
      !value ||
      (active === 'date' &&
        (!Number.isFinite(Date.parse(value)) ||
          new Date(value).toISOString().slice(0, 10) !== value))
    ) {
      say('Označte přesněji jeden údaj nebo ho napište do pole.');
      return;
    }
    setDraft({ ...draft, [active]: value });
    say('Vyplněno pole „' + t('invoice.' + active) + '“. Zkontrolujte hodnotu.');
  }
  const changes = Object.fromEntries(
    keys.filter((k) => draft[k] !== initial[k]).map((k) => [k, draft[k]]),
  );
  return (
    <dialog
      onClose={(e) => e.stopPropagation()}
      className="invoice-picker"
      ref={dialog}
      aria-label="Výběr údajů z dokladu"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
      }}
    >
      <header>
        <strong>Výběr údajů z dokladu</strong>
        <button type="button" onClick={() => close()}>
          Zrušit
        </button>
      </header>
      <section>
        <div className="pick-side">
          <b>1. Vyberte pole</b>
          {keys.map((key) => (
            <label
              key={key}
              className={active === key ? 'target' : ''}
              onClick={() => {
                if (!busy) {
                  activate(key);
                  mark(undefined);
                }
              }}
            >
              {t('invoice.' + key)}
              {key === 'amount' ? ' (Kč)' : ''}
              <input
                disabled={busy}
                type={key === 'date' ? 'date' : 'text'}
                value={draft[key] ?? ''}
                onFocus={() => activate(key)}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
              />
            </label>
          ))}
          <b>2. Označte hodnotu na dokladu</b>
          <div role="status">{message}</div>
          <button
            type="button"
            className="add-invoice"
            disabled={busy || !Object.keys(changes).length}
            onClick={() => close(changes)}
          >
            Přenést do formuláře
          </button>
        </div>
        <div className="pick-doc">
          <div>
            <button type="button" disabled={busy || num === 1} onClick={() => pageTo(num - 1)}>
              ← Zpět
            </button>
            {num} / {page?.count ?? '…'}
            <button
              type="button"
              disabled={busy || !page || num >= page.count}
              onClick={() => pageTo(num + 1)}
            >
              Další →
            </button>
            <button
              type="button"
              aria-label="Oddálit"
              disabled={zoom <= 75}
              onClick={() => setZoom(zoom - 25)}
            >
              −
            </button>
            {zoom} %
            <button
              type="button"
              aria-label="Přiblížit"
              disabled={zoom >= 250}
              onClick={() => setZoom(zoom + 25)}
            >
              +
            </button>
          </div>
          <div className="pick-scroll">
            <div style={{ position: 'relative', width: zoom + '%' }}>
              <canvas
                ref={view}
                hidden={!page}
                aria-label="Stránka dokladu"
                onPointerDown={(e) => {
                  if (busy || !e.isPrimary || e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  start.current = point(e);
                  mark(undefined);
                }}
                onPointerMove={(e) => {
                  if (start.current && e.isPrimary) mark(area(e));
                }}
                onPointerCancel={() => {
                  start.current = null;
                  mark(undefined);
                }}
                onPointerUp={(e) => {
                  if (e.isPrimary) void pick(e);
                }}
              />
              {page && rect && (
                <span
                  style={{
                    position: 'absolute',
                    pointerEvents: 'none',
                    background: '#0a85ec35',
                    outline: '2px solid #0672c9',
                    left: (100 * rect.x) / page.canvas.width + '%',
                    top: (100 * rect.y) / page.canvas.height + '%',
                    width: (100 * rect.w) / page.canvas.width + '%',
                    height: (100 * rect.h) / page.canvas.height + '%',
                  }}
                />
              )}
            </div>
          </div>
        </div>
      </section>
    </dialog>
  );
}
