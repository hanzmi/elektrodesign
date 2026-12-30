import { type McpSession, createMcpSession } from './mcpSession';
import { guiSession, screenImage } from './mcpGui';
import { createPortal } from 'react-dom';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { z } from 'zod';
import { useCatalog } from './catalog';
import { useRoutingOptions } from './editor/routing';
import { type BomTrade, TRADES } from '@ed/electrical';
import { ComparisonTable, McpHistory, TradePicker } from './McpParts';
import { useTranslation } from 'react-i18next';
import type { Proposal } from './mcpData';
import { useProjectStore } from './store';

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');

export function LiveMcp({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  const routing = useRef(opts);
  const { catalog } = useCatalog();
  const catalogRef = useRef(catalog);
  useEffect(() => {
    catalogRef.current = catalog;
  }, [catalog]);
  useEffect(() => {
    routing.current = opts;
  }, [opts]);
  const [readUrl, setReadUrl] = useState('');
  const [guiEnabled, setGuiEnabled] = useState(false);
  const [guiUrl, setGuiUrl] = useState('');
  const storageKey = 'elektrodesign:mcp:v1:' + project.id;
  const [permanent, setPermanent] = useState(false);
  const [session, setSession] = useState<{
    key: string;
    secret: string;
    gui: boolean;
    saved: boolean;
    /** Chybí = všechny profese i společné nastavení. */
    trades?: BomTrade[] | undefined;
  } | null>(null);
  const [trades, setTrades] = useState<ReadonlySet<BomTrade>>(new Set(TRADES));
  const active = session?.key === storageKey;
  useEffect(() => {
    setGuiEnabled(false);
    setPermanent(false);
    setTrades(new Set(TRADES));
    setMessage('');
    setSession(null);
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const saved = z
          .strictObject({
            secret: z.string().regex(/^[0-9a-f]{64}$/),
            gui: z.boolean(),
            trades: z.array(z.enum(TRADES)).min(1).optional(),
          })
          .parse(JSON.parse(raw));
        setSession({ ...saved, key: storageKey, saved: true });
      }
    } catch {
      setMessage('Trvalý odkaz nelze načíst.');
    }
    const changed = (e: StorageEvent) => {
      if (e.key === storageKey || e.key === null)
        setSession((current) => (current?.saved ? null : current));
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [storageKey]);
  const [url, setUrl] = useState('');
  const setStatus = useProjectStore((s) => s.setMcpStatus);
  useEffect(() => setStatus(!active ? 'off' : url ? 'on' : 'waiting'), [active, url, setStatus]);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<Proposal | null>(null);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setExcluded(new Set()), [pending]);
  /** Zpracování požadavků a schvalování; žije po dobu jednoho odkazu. */
  const live = useRef<McpSession | null>(null);
  useEffect(() => {
    if (!active) return;
    const mcp = createMcpSession({
      routing: () => routing.current,
      catalog: () => catalogRef.current,
      trades: session.trades ?? null,
      gui: session.gui ? { ...guiSession(), screenshot: screenImage } : null,
      onPending: setPending,
      onMessage: setMessage,
      openDialog: () => {
        if (dialog.current && !dialog.current.open) dialog.current.showModal();
      },
      closeDialog: () => dialog.current?.close(),
      onProjectClosed: () => setSession(null),
    });
    live.current = mcp;
    let socket: WebSocket | undefined;
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;
    const { secret } = session;
    const reconnect = () => {
      if (disposed) return;
      setMessage(
        'Spojení přerušeno. Zkouším obnovit stejný odkaz. Pokud je projekt otevřený dvakrát, zavři druhou kartu.',
      );
      retry = setTimeout(() => void open().catch(reconnect), delay);
      delay = Math.min(delay * 2, 30000);
    };
    const open = async () => {
      const guiToken = hex(
        new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))),
      );
      const token = hex(
        new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(guiToken))),
      );
      const readToken = hex(
        new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))),
      );
      if (disposed) return;
      if (session.saved) {
        try {
          const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
          if (
            saved?.secret !== secret ||
            saved.gui !== session.gui ||
            JSON.stringify(saved.trades) !== JSON.stringify(session.trades)
          ) {
            setSession(null);
            return;
          }
        } catch {
          setSession(null);
          setMessage('Trvalý odkaz nelze ověřit v úložišti prohlížeče.');
          return;
        }
      }
      const s = new WebSocket(
        location.origin.replace(/^http/, 'ws') + '/api/mcp/open?key=' + secret,
      );
      socket = s;
      s.onopen = () => {
        if (disposed) return;
        delay = 1000;
        setMessage('');
        if (session.gui) setGuiUrl(location.origin + '/api/mcp/gui/' + guiToken);
        setUrl(location.origin + '/api/mcp/propose/' + token);
        setReadUrl(location.origin + '/api/mcp/' + readToken);
      };
      s.onclose = reconnect;
      s.onmessage = async (e) => {
        const reply = await mcp.handle(e.data);
        if (reply !== null) s.send(reply);
      };
    };
    void open().catch(reconnect);
    return () => {
      disposed = true;
      mcp.dispose();
      live.current = null;
      setGuiUrl('');
      setReadUrl('');
      clearTimeout(retry);
      if (socket) {
        socket.onmessage = null;
        socket.onopen = null;
        socket.close();
      }
      setUrl('');
    };
  }, [active, project.id, dialog, session, storageKey]);
  return (
    <section>
      {active &&
        createPortal(
          <button
            data-mcp-private=""
            style={{
              position: 'fixed',
              right: 20,
              bottom: 32,
              zIndex: 999,
              background: '#075c4f',
              color: 'white',
              borderRadius: 8,
              padding: '7px 12px',
            }}
            onClick={() => dialog.current?.showModal()}
          >
            {pending ? 'MCP · Zkontrolovat návrh' : 'MCP · Sdílení zapnuto'}
          </button>,
          document.body,
        )}
      <h2 style={{ marginTop: 0 }}>Online MCP · {project.name}</h2>
      <p>
        Odkazy nemají časový limit. Zpřístupní místnosti, přístroje, KNX, kontroly, soupis, obvody a
        kabely. Jen druhý umožní posílat a stahovat návrhy. Každý návrh potvrzuješ tady. Tyto dva
        odkazy nezpřístupní obsah faktur, deníku ani příloh.
      </p>
      {!active ? (
        <label style={{ display: 'block', marginBottom: 12 }}>
          <input
            type="checkbox"
            checked={permanent}
            onChange={(e) => setPermanent(e.target.checked)}
          />{' '}
          Trvalý odkaz do ručního zrušení
          <small style={{ display: 'block' }}>
            Uloží klíč v tomto prohlížeči. Při otevření stejného projektu se automaticky obnoví i
            zvolená oprávnění. Používej jen na vlastním zařízení. Bez zaškrtnutí platí do zavření
            nebo obnovení karty.
          </small>
        </label>
      ) : (
        <p>
          <strong>
            {session.saved
              ? 'Trvalý odkaz do ručního zrušení'
              : 'Odkaz pro tuto kartu bez časového limitu'}
          </strong>
        </p>
      )}
      {!active && (
        <label style={{ display: 'block', marginBottom: 12 }}>
          <input
            type="checkbox"
            checked={guiEnabled}
            onChange={(e) => setGuiEnabled(e.target.checked)}
          />{' '}
          Povolit také ovládání webového editoru. Třetí odkaz zpřístupní viditelný obsah karty
          včetně výkresů, deníku a faktur. Každou akci potvrdím ručně.
        </label>
      )}
      {active ? (
        <p>
          {t('mcp.trades.active', {
            list:
              session.trades?.map((v) => t(`budget.trade.${v}`)).join(', ') ?? t('mcp.trades.all'),
          })}
        </p>
      ) : (
        <TradePicker value={trades} onChange={setTrades} />
      )}
      {!active ? (
        <button
          className="primary"
          disabled={!trades.size}
          onClick={() => {
            setMessage('');
            const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
            const limit =
              trades.size < TRADES.length ? TRADES.filter((v) => trades.has(v)) : undefined;
            if (permanent) {
              try {
                localStorage.setItem(
                  storageKey,
                  JSON.stringify({ secret, gui: guiEnabled, trades: limit }),
                );
              } catch {
                setMessage('Klíč nelze uložit. Povolte úložiště nebo vypněte trvalý odkaz.');
                return;
              }
            }
            setSession({
              key: storageKey,
              secret,
              gui: guiEnabled,
              saved: permanent,
              trades: limit,
            });
          }}
        >
          Vytvořit soukromý odkaz
        </button>
      ) : (
        <>
          {url ? (
            <>
              {guiUrl && (
                <div style={{ background: '#fff4db', padding: 10, marginBottom: 10 }}>
                  <label style={{ display: 'block' }}>
                    <input
                      type="checkbox"
                      defaultChecked={live.current?.records}
                      onChange={(e) => live.current?.allowRecords(e.target.checked)}
                    />{' '}
                    Povolit třetímu odkazu také čtení a návrhy změn deníku a faktur bez souborů
                    příloh. Jen pro tuto relaci.
                  </label>
                  <label>
                    Webový editor · obrazovka a ovládání
                    <input
                      readOnly
                      style={{ width: '100%' }}
                      value={guiUrl}
                      onFocus={(e) => e.target.select()}
                    />
                  </label>
                  <button
                    onClick={() =>
                      void navigator.clipboard.writeText(guiUrl).then(
                        () => setMessage('Odkaz editoru zkopírován.'),
                        () => setMessage('Zkopíruj adresu ručně.'),
                      )
                    }
                  >
                    Kopírovat pro ovládání editoru
                  </button>
                  <p>
                    Po připojení zavři toto okno. Sdílej jen s důvěryhodným klientem. Výběr souborů
                    a schvalování zůstává na tobě.
                  </p>
                </div>
              )}
              <label>
                Pouze čtení
                <input
                  readOnly
                  style={{ width: '100%' }}
                  value={readUrl}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <button
                onClick={() =>
                  void navigator.clipboard.writeText(readUrl).then(
                    () => setMessage('Odkaz pro čtení zkopírován.'),
                    () => setMessage('Zkopíruj adresu ručně.'),
                  )
                }
              >
                Kopírovat jen pro čtení
              </button>
              <label>
                Adresa serveru MCP · čtení a návrhy
                <input
                  readOnly
                  style={{ width: '100%' }}
                  value={url}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <button
                onClick={() =>
                  void navigator.clipboard.writeText(url).then(
                    () => setMessage('Odkaz zkopírován.'),
                    () => setMessage('Zkopíruj adresu ručně.'),
                  )
                }
              >
                Kopírovat pro návrhy
              </button>
              <p>
                V ChatGPT v režimu vývojáře vytvoř aplikaci MCP s touto adresou bez dalšího
                ověřování. V Codexu zvolte HTTP server. Nechte kartu výkresu otevřenou. Odkaz
                nesdílejte v chatu.
              </p>
            </>
          ) : (
            <p>Připojuji…</p>
          )}
          <button
            onClick={() => {
              if (session.saved) {
                try {
                  localStorage.removeItem(storageKey);
                } catch {
                  setMessage(
                    'Klíč nešlo odstranit. Vymaž ho v nastavení webu před dalším otevřením.',
                  );
                  setSession(null);
                  return;
                }
              }
              setSession(null);
              setPermanent(false);
              setGuiEnabled(false);
              setTrades(new Set(TRADES));
              setMessage('Sdílení ukončeno.');
            }}
          >
            {session.saved ? 'Zrušit trvalý odkaz' : 'Ukončit sdílení'}
          </button>
        </>
      )}
      <p role="status">{message}</p>
      {pending && (
        <>
          <h3>{pending.undoOf ? 'Vrácení návrhu' : 'Návrh změn'}</h3>
          {pending.comparison && <ComparisonTable {...pending.comparison} />}
          {pending.impact !== undefined && (
            <details>
              <summary>Rozdíl, mazání, nálezy a délky kabelů</summary>
              <pre style={{ maxHeight: 200, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
                {JSON.stringify(pending.impact, null, 2)}
              </pre>
            </details>
          )}
          <ul style={{ maxHeight: 200, overflow: 'auto', overflowWrap: 'anywhere' }}>
            {pending.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {pending.items && (
            <ul
              data-testid="mcp-items"
              style={{ maxHeight: 260, overflow: 'auto', listStyle: 'none', padding: 0 }}
            >
              {pending.items.map((i) => (
                <li key={i.key}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!excluded.has(i.key)}
                      onChange={(e) => {
                        const next = new Set(excluded);
                        if (e.target.checked) next.delete(i.key);
                        else next.add(i.key);
                        setExcluded(next);
                      }}
                    />
                    <span>{i.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <button
            disabled={pending.select?.(excluded).count === 0}
            onClick={() => live.current?.approve(pending, excluded)}
          >
            Použít změny
          </button>
          <button onClick={() => live.current?.reject(pending)}>Odmítnout</button>
        </>
      )}
      <McpHistory projectId={project.id} version={(pending?.proposalId ?? '') + message} />
    </section>
  );
}
