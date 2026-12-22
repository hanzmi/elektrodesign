import { createPortal } from 'react-dom';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { z } from 'zod';
import { type Id, type Project, type Command } from '@ed/core';
import { busLineChain } from '@ed/electrical';
import { updateDevice } from '@ed/geometry';
import { useProjectStore } from './store';

const changes = z
  .array(
    z.strictObject({
      id: z.string(),
      heightMm: z.int().nonnegative().optional(),
      label: z.string().trim().max(120).optional(),
      cableEntry: z.enum(['floorConduit', 'ceilingConduit']).optional(),
    }),
  )
  .min(1)
  .max(50);
type Proposal = { project: Project; commands: Command[]; lines: string[] };
function proposal(project: Project, args: unknown): Proposal {
  const rows = z.strictObject({ changes }).parse(args).changes;
  const seen = new Set<string>();
  const lines: string[] = [];
  const commands = rows.map(({ id, heightMm, label, cableEntry }) => {
    const d = project.devices[id as Id];
    if (
      !Object.hasOwn(project.devices, id) ||
      !d ||
      d.locked ||
      seen.has(id) ||
      (d.placement.kind === 'assembly' && (heightMm !== undefined || cableEntry !== undefined))
    )
      throw Error();
    seen.add(id);
    const parts: string[] = [];
    if (heightMm !== undefined)
      parts.push('výška ' + (d.heightMm ?? 'výchozí') + ' → ' + heightMm + ' mm');
    if (label !== undefined)
      parts.push('označení ' + JSON.stringify(d.label) + ' → ' + JSON.stringify(label));
    const entry = (v?: string | null) =>
      v === 'floorConduit' ? 'podlahou' : v === 'ceilingConduit' ? 'stropem' : 'automaticky';
    if (cableEntry) parts.push('přívod ' + entry(d.cableEntry) + ' → ' + entry(cableEntry));
    if (!parts.length) throw Error();
    lines.push(
      [project.floors[d.floorId]?.name, d.catalogCode, d.label, id, parts.join(', ')].join(' · '),
    );
    return updateDevice({
      id: d.id,
      ...(heightMm !== undefined ? { heightMm } : {}),
      ...(label !== undefined ? { label } : {}),
      ...(cableEntry ? { cableEntry } : {}),
    });
  });
  return { project, commands, lines };
}
function read(p: Project, name: string, args: unknown) {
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
  if (name !== 'list_devices') throw Error();
  const { search, offset, floorId } = z
    .strictObject({
      search: z.string().default(''),
      offset: z.int().nonnegative().default(0),
      floorId: z.string().optional(),
    })
    .parse(args);
  const all = Object.values(p.devices).filter(
    (d) =>
      (!floorId || floorId === d.floorId) &&
      (d.catalogCode + ' ' + d.label).toLowerCase().includes(search.toLowerCase()),
  );
  return {
    total: all.length,
    offset,
    devices: all
      .slice(offset, offset + 50)
      .map(({ id, floorId, label, catalogCode, heightMm, cableEntry, locked, placement }) => ({
        id,
        floorId,
        label,
        catalogCode,
        heightMm,
        cableEntry,
        locked,
        placement,
      })),
  };
}
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');

export function LiveMcp({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  const project = useProjectStore((s) => s.project);
  const [active, setActive] = useState(false);
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<Proposal | null>(null);
  const queue = useRef<Proposal | null>(null);
  useEffect(() => {
    if (!active) return;
    const id = project.id;
    let socket: WebSocket | undefined;
    let disposed = false;
    const stop = (reason: string) => {
      if (!disposed) {
        setActive(false);
        setMessage(reason);
      }
    };
    const timeout = setTimeout(() => stop('Platnost odkazu vypršela.'), 1800000);
    const open = async () => {
      const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
      const token = hex(
        new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))),
      );
      if (disposed) return;
      const s = new WebSocket(
        location.origin.replace(/^http/, 'ws') + '/api/mcp/open?key=' + secret,
      );
      socket = s;
      s.onopen = () => setUrl(location.origin + '/api/mcp/' + token);
      s.onclose = () => stop('Spojení skončilo. Zkontroluj dostupnost online serveru.');
      s.onmessage = (e) => {
        const p = useProjectStore.getState().project;
        if (disposed || p.id !== id) return;
        const { name, key, args } = JSON.parse(e.data);
        try {
          let data: unknown;
          if (name === 'preview_changes') {
            if (queue.current) throw Error();
            const next = proposal(p, args);
            queue.current = next;
            setPending(next);
            if (dialog.current && !dialog.current.open) dialog.current.showModal();
            data = { status: 'Čeká na potvrzení v ElektroDesignu', changes: next.lines };
          } else data = read(p, name, args);
          s.send(
            JSON.stringify({
              key,
              result: { content: [{ type: 'text', text: JSON.stringify(data) }] },
            }),
          );
        } catch {
          s.send(
            JSON.stringify({
              key,
              result: {
                isError: true,
                content: [
                  {
                    type: 'text',
                    text: 'Neplatné parametry, zamčený prvek, společný rámeček nebo čekající návrh.',
                  },
                ],
              },
            }),
          );
        }
      };
    };
    void open().catch(() => stop('Připojení se nezdařilo.'));
    const unsubscribe = useProjectStore.subscribe((state, old) => {
      if (state.project.id !== id) stop('Projekt se změnil.');
      else if (state.project !== old.project && queue.current) {
        queue.current = null;
        setPending(null);
        setMessage('Výkres se změnil. Vyžádej si nový návrh.');
      }
    });
    return () => {
      disposed = true;
      clearTimeout(timeout);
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
  }, [active, project.id, dialog]);
  return (
    <section>
      {active &&
        createPortal(
          <button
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
        Kdo má odkaz, může 30 minut číst místnosti, přístroje a linie KNX a navrhovat úpravy. Každý
        návrh potvrzuješ tady. Faktury, deník a přílohy se nesdílí.
      </p>
      {!active ? (
        <button
          className="primary"
          onClick={() => {
            setMessage('');
            setActive(true);
          }}
        >
          Vytvořit soukromý odkaz
        </button>
      ) : (
        <>
          {url ? (
            <>
              <label>
                Adresa serveru MCP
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
                Kopírovat odkaz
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
              setActive(false);
              setMessage('Sdílení ukončeno.');
            }}
          >
            Ukončit sdílení
          </button>
        </>
      )}
      <p role="status">{message}</p>
      {pending && (
        <>
          <h3>Návrh změn</h3>
          <ul style={{ maxHeight: 200, overflow: 'auto', overflowWrap: 'anywhere' }}>
            {pending.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <button
            onClick={() => {
              const s = useProjectStore.getState();
              if (s.project !== pending.project || queue.current !== pending) return;
              queue.current = null;
              setPending(null);
              s.batch(pending.commands, 'Návrh MCP');
              setMessage('Návrh předán editoru.');
            }}
          >
            Použít změny
          </button>
          <button
            onClick={() => {
              queue.current = null;
              setPending(null);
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
