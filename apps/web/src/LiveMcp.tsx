import { features, isFeature } from './mcpFeatures';
import { readSection, runFeature } from './mcpHandlers';
import { editProposal, prepareProposal, replay, undoProposal, type Applied } from './mcpEdit';
import { listGeometry, listCatalog, renderPlan } from './mcpRead';
import { guiSession, screenImage } from './mcpGui';
import { routingProposal } from './mcpRouting';
import { createPortal } from 'react-dom';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { z } from 'zod';
import { type Project } from '@ed/core';
import { useCatalog } from './catalog';
import { busLineChain, groupAddressCsv, groupAddressXml } from '@ed/electrical';
import { useRoutingOptions } from './editor/routing';
import { wiringProposal, detail, proposal, type Proposal } from './mcpData';
import { type KnxDetail, listRoomTemplates, page, previewRoomTemplates } from './mcpKnx';
import { useProjectStore } from './store';
import cs from './locales/cs.json';

const waitingText = (p: Proposal) =>
  'Čeká návrh ' + p.proposalId + '. Nejdřív jej potvrď v aplikaci nebo stáhni.';

function read(p: Project, name: string) {
  if (name === 'project_summary')
    return {
      name: p.name,
      floors: Object.values(p.floors).map(({ id, name, clearHeightMm }) => ({
        id,
        name,
        clearHeightMm,
      })),
      rooms: Object.values(p.rooms).map(({ id, floorId, name, number }) => ({
        id,
        floorId,
        name,
        number,
      })),
      panels: Object.values(p.panels).map(({ deviceId, label }) => ({ deviceId, label })),
      knx: Object.values(p.busLines).map((l) => ({
        line: l.area + '.' + l.line,
        ...busLineChain(p, l.id),
      })),
      deviceCount: Object.keys(p.devices).length,
    };
}
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');

export function LiveMcp({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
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
  const statuses = useRef(new Map<string, string>());
  /** Podrobnosti posledního návrhu KNX pro další stránky přes proposal_status. */
  const details = useRef<{ proposalId: string; list: KnxDetail[]; applied?: number } | null>(null);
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
  } | null>(null);
  const active = session?.key === storageKey;
  useEffect(() => {
    setGuiEnabled(false);
    setPermanent(false);
    setMessage('');
    setSession(null);
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const saved = z
          .strictObject({ secret: z.string().regex(/^[0-9a-f]{64}$/), gui: z.boolean() })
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
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<Proposal | null>(null);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setExcluded(new Set()), [pending]);
  const records = useRef(false);
  const last = useRef<Applied | null>(null);
  const queue = useRef<Proposal | null>(null);
  useEffect(() => {
    if (!active) return;
    const id = project.id;
    const gui = session.gui ? guiSession() : null;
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
          if (saved?.secret !== secret || saved.gui !== session.gui) {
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
        if (gui) setGuiUrl(location.origin + '/api/mcp/gui/' + guiToken);
        setUrl(location.origin + '/api/mcp/propose/' + token);
        setReadUrl(location.origin + '/api/mcp/' + readToken);
      };
      s.onclose = reconnect;
      s.onmessage = async (e) => {
        const p = useProjectStore.getState().project;
        if (disposed || p.id !== id) return;
        const { name, key, args, guiScope } = JSON.parse(e.data);
        const allowRecords = guiScope === true && !!gui && records.current;
        try {
          let data: unknown;
          if ((name === 'gui_screenshot' && gui) || name === 'render_plan') {
            const image = name === 'render_plan' ? await renderPlan(p, args) : await screenImage();
            if (image.data.length > 980000)
              throw Error('PNG je příliš velké. Vyber konkrétní místnost.');
            if (!disposed && useProjectStore.getState().project.id === id)
              s.send(JSON.stringify({ key, result: { content: [image] } }));
            return;
          }
          const feature = isFeature(name) ? name : null;
          if (name === 'read_private_section') {
            if (!allowRecords)
              throw Error('Povol přístup k deníku a fakturám pro tuto relaci v okně MCP.');
            const query = features.read_project_section.schema
              .extend({ section: z.enum(['diary', 'invoices']) })
              .parse(args);
            data = readSection(p, query, true);
          } else if (feature && features[feature].mode === 'read')
            data = await runFeature(
              feature,
              p,
              routing.current.itemOf,
              args,
              routing.current,
              catalogRef.current.items,
            );
          else if (name === 'list_geometry') data = listGeometry(p, args);
          else if (name === 'list_catalog') data = listCatalog(catalogRef.current, args);
          else if (name === 'gui_state' && gui) data = gui.state(args);
          else if (name === 'list_knx')
            data = {
              lines: read(p, 'project_summary')?.knx,
              members: Object.values(p.busMembers).map((m) => {
                const line = p.busLines[m.lineId];
                return { ...m, address: line ? [line.area, line.line, m.index].join('.') : null };
              }),
              groupAddresses: Object.values(p.groupAddresses),
              controls: Object.values(p.controlLinks),
            };
          else if (name === 'ets_csv') {
            const { format } = z
              .strictObject({ format: z.enum(['csv', 'xml']).default('csv') })
              .parse(args);
            const etsOpts = { itemOf: routing.current.itemOf, verifyText: cs.knx.verify };
            data =
              format === 'xml'
                ? { xml: groupAddressXml(p, etsOpts) }
                : { csv: groupAddressCsv(p, etsOpts) };
          } else if (name === 'list_room_templates') data = listRoomTemplates(p, args);
          else if (name === 'preview_room_templates') {
            if (queue.current) throw Error(waitingText(queue.current));
            const next = previewRoomTemplates(p, args, routing.current);
            data = next.data;
            if (next.proposal) {
              details.current = { proposalId: next.proposal.proposalId, list: next.details };
              queue.current = next.proposal;
              setPending(next.proposal);
              if (dialog.current && !dialog.current.open) dialog.current.showModal();
              statuses.current.set(next.proposal.proposalId, 'pending');
            }
          } else if (
            (name === 'preview_gui' && gui) ||
            name === 'undo_proposal' ||
            (feature && features[feature].mode === 'proposal') ||
            name === 'preview_edit' ||
            name === 'preview_changes' ||
            name === 'preview_wiring' ||
            name === 'preview_routing'
          ) {
            if (queue.current) throw Error(waitingText(queue.current));
            if (
              name === 'undo_proposal' &&
              !allowRecords &&
              last.current &&
              (last.current.before.diary !== last.current.after.diary ||
                last.current.before.invoices !== last.current.after.invoices)
            )
              throw Error('Vrácení vyžaduje souhlas pro deník a faktury.');
            const restore =
              feature === 'preview_restore_backup'
                ? await runFeature(feature, p, routing.current.itemOf, args)
                : null;
            // čtení zálohy chvíli trvá, mezitím mohl přijít jiný návrh nebo změna výkresu
            if (disposed) return;
            if (queue.current) throw Error(waitingText(queue.current));
            if (useProjectStore.getState().project !== p)
              throw Error('Výkres se změnil. Vyžádej si nový návrh.');
            const next = prepareProposal(
              restore
                ? restore
                : feature === 'preview_cabling' || feature === 'preview_create_backup'
                  ? runFeature(feature, p, routing.current.itemOf, args)
                  : feature
                    ? editProposal(
                        p,
                        runFeature(feature, p, routing.current.itemOf, args),
                        routing.current,
                      )
                    : name === 'undo_proposal'
                      ? undoProposal(p, args, last.current, routing.current)
                      : name === 'preview_edit'
                        ? editProposal(p, args, routing.current, allowRecords)
                        : name === 'preview_gui' && gui
                          ? gui.preview(args)
                          : name === 'preview_routing'
                            ? routingProposal(p, args, routing.current)
                            : name === 'preview_wiring'
                              ? wiringProposal(p, args, routing.current)
                              : proposal(p, args),
              routing.current,
            );
            if (
              JSON.stringify(JSON.stringify({ impact: next.impact, changes: next.lines })).length >
              970000
            )
              throw Error('Náhled je příliš velký. Rozděl změny na menší dávky.');
            queue.current = next;
            setPending(next);
            if (dialog.current && !dialog.current.open) dialog.current.showModal();
            statuses.current.set(next.proposalId, 'pending');
            data = {
              proposalId: next.proposalId,
              status: 'pending',
              changes: next.lines,
              impact: next.impact,
            };
          } else if (name === 'proposal_status' || name === 'withdraw_proposal') {
            const input = z
              .strictObject({
                proposalId: z.string().optional(),
                offset: z.int().nonnegative().optional(),
              })
              .parse(args);
            const proposalId =
              input.proposalId ??
              (name === 'proposal_status' ? [...statuses.current.keys()].at(-1) : undefined);
            if (!proposalId || !statuses.current.has(proposalId))
              throw Error('Návrh nebyl nalezen v této relaci.');
            if (name === 'withdraw_proposal') {
              if (queue.current?.proposalId !== proposalId)
                throw Error('Stáhnout lze jen čekající návrh.');
              statuses.current.set(proposalId, 'withdrawn');
              queue.current = null;
              setPending(null);
              setMessage('Návrh stažen klientem MCP.');
            }
            data = {
              proposalId,
              status: statuses.current.get(proposalId),
              ...(details.current?.proposalId === proposalId && {
                ...(details.current.applied !== undefined && { applied: details.current.applied }),
                ...(input.offset !== undefined && page(details.current.list, input.offset)),
              }),
            };
          } else
            data =
              name === 'project_summary' ? read(p, name) : detail(p, name, args, routing.current);
          const message = JSON.stringify({
            key,
            result: { content: [{ type: 'text', text: JSON.stringify(data) }] },
          });
          if (message.length > 990000)
            throw Error('Příliš velká odpověď. Použij filtr nebo menší stránku.');
          s.send(message);
        } catch (err) {
          s.send(
            JSON.stringify({
              key,
              result: {
                isError: true,
                content: [
                  {
                    type: 'text',
                    text: err instanceof Error ? err.message : 'Chyba zpracování požadavku.',
                  },
                ],
              },
            }),
          );
        }
      };
    };
    void open().catch(reconnect);
    const unsubscribe = useProjectStore.subscribe((state, old) => {
      if (state.project.id !== id) setSession(null);
      else if (state.project !== old.project && queue.current) {
        statuses.current.set(queue.current.proposalId, 'stale');
        queue.current = null;
        setPending(null);
        setMessage('Výkres se změnil. Vyžádej si nový návrh.');
      }
    });
    return () => {
      disposed = true;
      records.current = false;
      last.current = null;
      statuses.current.clear();
      details.current = null;
      setGuiUrl('');
      setReadUrl('');
      clearTimeout(retry);
      unsubscribe();
      if (socket) {
        socket.onmessage = null;
        socket.onopen = null;
        socket.close();
      }
      queue.current = null;
      setPending(null);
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
      {!active ? (
        <button
          className="primary"
          onClick={() => {
            setMessage('');
            const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
            if (permanent) {
              try {
                localStorage.setItem(storageKey, JSON.stringify({ secret, gui: guiEnabled }));
              } catch {
                setMessage('Klíč nelze uložit. Povol úložiště nebo vypni trvalý odkaz.');
                return;
              }
            }
            setSession({ key: storageKey, secret, gui: guiEnabled, saved: permanent });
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
                      defaultChecked={records.current}
                      onChange={(e) => {
                        records.current = e.target.checked;
                      }}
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
                ověřování. V Codexu zvol HTTP server. Nech kartu výkresu otevřenou. Odkaz nesdílej v
                chatu.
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
            onClick={() => {
              const s = useProjectStore.getState();
              if (s.project !== pending.project || queue.current !== pending) return;
              queue.current = null;
              setPending(null);
              if (pending.perform) {
                dialog.current?.close();
                try {
                  const running = pending.perform();
                  if (running) {
                    const { proposalId } = pending;
                    statuses.current.set(proposalId, 'dispatched');
                    setMessage('Provádím…');
                    void running.then(
                      () => {
                        statuses.current.set(proposalId, 'applied');
                        setMessage('Návrh proveden.');
                      },
                      (err: unknown) => {
                        statuses.current.set(proposalId, 'failed');
                        setMessage(err instanceof Error ? err.message : 'Akci nelze provést.');
                        if (dialog.current && !dialog.current.open) dialog.current.showModal();
                      },
                    );
                    return;
                  }
                  statuses.current.set(pending.proposalId, 'dispatched');
                  setMessage('Akce předána editoru.');
                } catch (err) {
                  statuses.current.set(pending.proposalId, 'failed');
                  setMessage(err instanceof Error ? err.message : 'Akci nelze provést.');
                  dialog.current?.showModal();
                }
                return;
              }
              if (pending.undoOf) {
                if (
                  last.current?.after !== s.project ||
                  last.current.proposalId !== pending.undoOf ||
                  !s.history.canUndo
                ) {
                  statuses.current.set(pending.proposalId, 'stale');
                  setMessage('Zastaralý návrh.');
                  return;
                }
                s.undo();
                last.current = null;
                statuses.current.set(pending.undoOf, 'undone');
                statuses.current.set(pending.proposalId, 'applied');
                setMessage('Návrh vrácen.');
                return;
              }
              const chosen = pending.select?.(excluded);
              s.batch(
                chosen?.commands ?? pending.commands,
                'Návrh MCP',
                replay(pending.generated ?? [], pending.automation),
              );
              const error = useProjectStore.getState().commandError;
              const after = useProjectStore.getState().project;
              if (!error && after !== s.project)
                last.current = { before: s.project, after, proposalId: pending.proposalId };
              statuses.current.set(pending.proposalId, error ? 'failed' : 'applied');
              if (!error && chosen && details.current?.proposalId === pending.proposalId)
                details.current.applied = chosen.count;
              setMessage(error || 'Návrh proveden. Všechny změny vrátíš jedním krokem Zpět.');
            }}
          >
            Použít změny
          </button>
          <button
            onClick={() => {
              queue.current = null;
              setPending(null);
              statuses.current.set(pending.proposalId, 'rejected');
              setMessage('Návrh odmítnut.');
            }}
          >
            Odmítnout
          </button>
        </>
      )}
    </section>
  );
}
