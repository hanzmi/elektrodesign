import { z } from 'zod';
import type { Catalog } from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import {
  type RoutingOptions,
  busLineChain,
  groupAddressCsv,
  groupAddressXml,
} from '@ed/electrical';
import cs from './locales/cs.json';
import { type Proposal, detail, proposal, wiringProposal } from './mcpData';
import { type Applied, editProposal, prepareProposal, replay, undoProposal } from './mcpEdit';
import { type Feature, features, isFeature } from './mcpFeatures';
import { readSection, runFeature } from './mcpHandlers';
import { type KnxDetail, listRoomTemplates, page, previewRoomTemplates } from './mcpKnx';
import { listCatalog, listGeometry, renderPlan } from './mcpRead';
import { routingProposal } from './mcpRouting';
import { type baseTools, editorTools } from './mcpTools';
import { useProjectStore } from './store';

/** Co relace potřebuje od aplikace. Testy dodají náhradu bez DOM. */
export interface McpHost {
  routing(): RoutingOptions;
  catalog(): Catalog;
  /** Ovládání editoru; null, když ho uživatel pro odkaz nepovolil. */
  gui: {
    state(args: unknown): unknown;
    preview(args: unknown): Proposal;
    screenshot(): Promise<{ data: string }>;
  } | null;
  onPending(pending: Proposal | null): void;
  onMessage(text: string): void;
  openDialog(): void;
  closeDialog(): void;
  /** Otevřel se jiný projekt, relace k němu přístup nemá. */
  onProjectClosed(): void;
}

interface Call {
  p: Project;
  args: unknown;
  /** Zvláštní souhlas s deníkem a fakturami. */
  records: boolean;
}
type ModeOf<T, M> = { [K in keyof T]: T[K] extends { mode: M } ? K : never }[keyof T];
type Handler<R> = (call: Call) => R;

const has = <T extends object>(map: T, name: string): name is Extract<keyof T, string> =>
  Object.hasOwn(map, name);

export function projectSummary(p: Project) {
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

/**
 * Relace online MCP nad otevřeným projektem: zpracuje požadavek klienta a drží jediný čekající
 * návrh. Klient se dostane jen k `handle`. `approve` a `reject` volá výhradně tlačítko v aplikaci,
 * žádný nástroj na ně nevede.
 */
export function createMcpSession(host: McpHost) {
  const projectId: Id = useProjectStore.getState().project.id;
  const statuses = new Map<string, string>();
  let queue: Proposal | null = null;
  let last: Applied | null = null;
  /** Podrobnosti posledního návrhu KNX pro další stránky přes proposal_status. */
  let details: { proposalId: string; list: KnxDetail[]; applied?: number } | null = null;
  let records = false;
  let disposed = false;

  const setQueue = (next: Proposal | null) => {
    queue = next;
    host.onPending(next);
  };
  const enqueue = (next: Proposal) => {
    setQueue(next);
    host.openDialog();
    statuses.set(next.proposalId, 'pending');
  };
  const requireFree = () => {
    if (queue)
      throw Error(
        'Čeká návrh ' + queue.proposalId + '. Nejdřív jej potvrď v aplikaci nebo stáhni.',
      );
  };
  const status = (proposalId: string, offset?: number) => ({
    proposalId,
    status: statuses.get(proposalId),
    ...(details?.proposalId === proposalId && {
      ...(details.applied !== undefined && { applied: details.applied }),
      ...(offset !== undefined && page(details.list, offset)),
    }),
  });
  const statusInput = (args: unknown) =>
    z
      .strictObject({
        proposalId: z.string().optional(),
        offset: z.int().nonnegative().optional(),
      })
      .parse(args);
  const known = (proposalId: string | undefined) => {
    if (!proposalId || !statuses.has(proposalId)) throw Error('Návrh nebyl nalezen v této relaci.');
    return proposalId;
  };
  const table =
    (name: 'list_devices' | 'list_routes' | 'list_cables' | 'list_circuits' | 'validate_project') =>
    ({ p, args }: Call) =>
      detail(p, name, args, host.routing());
  const image = async (source: Promise<{ data: string }>) => {
    const result = await source;
    if (result.data.length > 980000) throw Error('PNG je příliš velké. Vyber konkrétní místnost.');
    return result;
  };
  const editor = () => {
    if (!host.gui) throw Error('Ovládání editoru není pro tento odkaz povolené.');
    return host.gui;
  };

  // Typ vynutí obsluhu každého nástroje z mcpTools.ts, chybějící neprojde překladem ani testem.
  const images: Record<'render_plan' | 'gui_screenshot', Handler<Promise<object>>> = {
    render_plan: ({ p, args }) => image(renderPlan(p, args)),
    gui_screenshot: () => image(editor().screenshot()),
  };
  const reads: Record<
    Exclude<
      ModeOf<typeof baseTools, 'read'> | ModeOf<typeof editorTools, 'read'>,
      keyof typeof images
    >,
    Handler<unknown>
  > = {
    project_summary: ({ p }) => projectSummary(p),
    list_geometry: ({ p, args }) => listGeometry(p, args),
    list_catalog: ({ args }) => listCatalog(host.catalog(), args),
    list_devices: table('list_devices'),
    list_routes: table('list_routes'),
    list_cables: table('list_cables'),
    list_circuits: table('list_circuits'),
    validate_project: table('validate_project'),
    list_knx: ({ p }) => ({
      lines: projectSummary(p).knx,
      members: Object.values(p.busMembers).map((m) => {
        const line = p.busLines[m.lineId];
        return { ...m, address: line ? [line.area, line.line, m.index].join('.') : null };
      }),
      groupAddresses: Object.values(p.groupAddresses),
      controls: Object.values(p.controlLinks),
    }),
    ets_csv: ({ p, args }) => {
      const { format } = z
        .strictObject({ format: z.enum(['csv', 'xml']).default('csv') })
        .parse(args);
      const opts = { itemOf: host.routing().itemOf, verifyText: cs.knx.verify };
      return format === 'xml'
        ? { xml: groupAddressXml(p, opts) }
        : { csv: groupAddressCsv(p, opts) };
    },
    list_room_templates: ({ p, args }) => listRoomTemplates(p, args),
    proposal_status: ({ args }) => {
      const { proposalId, offset } = statusInput(args);
      return status(known(proposalId ?? [...statuses.keys()].at(-1)), offset);
    },
    read_private_section: ({ p, args, records }) => {
      if (!records) throw Error('Povol přístup k deníku a fakturám pro tuto relaci v okně MCP.');
      const query = features.read_project_section.schema
        .extend({ section: z.enum(['diary', 'invoices']) })
        .parse(args);
      return readSection(p, query, true);
    },
    gui_state: ({ args }) => editor().state(args),
  };
  const proposals: Record<
    Exclude<
      ModeOf<typeof baseTools, 'proposal'> | ModeOf<typeof editorTools, 'proposal'>,
      'preview_room_templates'
    >,
    Handler<Proposal>
  > = {
    preview_edit: ({ p, args, records }) => editProposal(p, args, host.routing(), records),
    preview_routing: ({ p, args }) => routingProposal(p, args, host.routing()),
    preview_wiring: ({ p, args }) => wiringProposal(p, args, host.routing()),
    preview_changes: ({ p, args }) => proposal(p, args),
    preview_gui: ({ args }) => editor().preview(args),
    undo_proposal: ({ p, args, records }) => {
      if (
        !records &&
        last &&
        (last.before.diary !== last.after.diary || last.before.invoices !== last.after.invoices)
      )
        throw Error('Vrácení vyžaduje souhlas pro deník a faktury.');
      return undoProposal(p, args, last, host.routing());
    },
  };
  /** Nástroje s vlastní odpovědí mimo společný tvar návrhu. */
  const controls: Record<
    ModeOf<typeof baseTools, 'control'> | 'preview_room_templates',
    Handler<unknown>
  > = {
    preview_room_templates: ({ p, args }) => {
      requireFree();
      const next = previewRoomTemplates(p, args, host.routing());
      if (next.proposal) {
        details = { proposalId: next.proposal.proposalId, list: next.details };
        enqueue(next.proposal);
      }
      return next.data;
    },
    withdraw_proposal: ({ args }) => {
      const proposalId = known(statusInput(args).proposalId);
      if (queue?.proposalId !== proposalId) throw Error('Stáhnout lze jen čekající návrh.');
      statuses.set(proposalId, 'withdrawn');
      setQueue(null);
      host.onMessage('Návrh stažen klientem MCP.');
      return status(proposalId);
    },
  };

  /** Návrh z mcpHandlers: hotové příkazy, nebo operace pro společnou dávku. */
  const featureProposal = (name: Feature, { p, args }: Call): Proposal | Promise<Proposal> => {
    const opts = host.routing();
    const next = runFeature(name, p, opts.itemOf, args, opts) as
      Proposal | Promise<Proposal> | { operations: object[] };
    return 'operations' in next ? editProposal(p, next, opts) : next;
  };
  const submit = (next: Proposal) => {
    const ready = prepareProposal(next, host.routing());
    const { proposalId, impact, lines } = ready;
    if (JSON.stringify(JSON.stringify({ impact, changes: lines })).length > 970000)
      throw Error('Náhled je příliš velký. Rozděl změny na menší dávky.');
    enqueue(ready);
    return { proposalId, status: 'pending', changes: lines, impact };
  };

  /** Vrátí obsah odpovědi, nebo null, když se relace mezitím ukončila. */
  async function call(name: string, input: Call): Promise<object[] | null> {
    if (has(images, name)) {
      const content = await images[name](input);
      return disposed || useProjectStore.getState().project.id !== projectId ? null : [content];
    }
    let data: unknown;
    if (isFeature(name) && features[name].mode === 'read')
      data = await runFeature(
        name,
        input.p,
        host.routing().itemOf,
        input.args,
        host.routing(),
        host.catalog().items,
      );
    else if (has(reads, name)) data = reads[name](input);
    else if (has(controls, name)) data = controls[name](input);
    else if (has(proposals, name)) {
      requireFree();
      data = submit(proposals[name](input));
    } else if (isFeature(name)) {
      requireFree();
      const next = featureProposal(name, input);
      if (next instanceof Promise) {
        const loaded = await next;
        // čtení zálohy chvíli trvá, mezitím mohl přijít jiný návrh nebo změna výkresu
        if (disposed) return null;
        requireFree();
        if (useProjectStore.getState().project !== input.p)
          throw Error('Výkres se změnil. Vyžádej si nový návrh.');
        data = submit(loaded);
      } else data = submit(next);
    } else throw Error('Neznámý nástroj ' + name);
    return [{ type: 'text', text: JSON.stringify(data) }];
  }

  /** Zpracuje zprávu přeposlanou Workerem. Vrací odpověď k odeslání, null = neodpovídat. */
  async function handle(raw: string): Promise<string | null> {
    const p = useProjectStore.getState().project;
    if (disposed || p.id !== projectId) return null;
    const { name, key, args, guiScope } = JSON.parse(raw);
    try {
      if (Object.hasOwn(editorTools, name) && !(guiScope === true && host.gui))
        throw Error('Ovládání editoru není pro tento odkaz povolené.');
      const allowed = guiScope === true && !!host.gui && records;
      const content = await call(name, { p, args, records: allowed });
      if (!content) return null;
      const message = JSON.stringify({ key, result: { content } });
      if (message.length > 990000)
        throw Error('Příliš velká odpověď. Použij filtr nebo menší stránku.');
      return message;
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Chyba zpracování požadavku.';
      return JSON.stringify({ key, result: { isError: true, content: [{ type: 'text', text }] } });
    }
  }

  function perform(pending: Proposal & { perform: NonNullable<Proposal['perform']> }) {
    const { proposalId } = pending;
    const failed = (err: unknown) => {
      statuses.set(proposalId, 'failed');
      host.onMessage(err instanceof Error ? err.message : 'Akci nelze provést.');
      host.openDialog();
    };
    host.closeDialog();
    try {
      const running = pending.perform();
      statuses.set(proposalId, 'dispatched');
      host.onMessage(running ? 'Provádím…' : 'Akce předána editoru.');
      void running?.then(() => {
        statuses.set(proposalId, 'applied');
        host.onMessage('Návrh proveden.');
      }, failed);
    } catch (err) {
      failed(err);
    }
  }

  /** Potvrzení uživatelem. Zastaralý nebo už vyřízený návrh se neprovede. */
  function approve(pending: Proposal, excluded: ReadonlySet<string> = new Set()) {
    const s = useProjectStore.getState();
    if (disposed || s.project !== pending.project || queue !== pending) return;
    setQueue(null);
    const { proposalId } = pending;
    if (pending.perform) return perform({ ...pending, perform: pending.perform });
    if (pending.undoOf) {
      if (last?.after !== s.project || last.proposalId !== pending.undoOf || !s.history.canUndo) {
        statuses.set(proposalId, 'stale');
        host.onMessage('Zastaralý návrh.');
        return;
      }
      s.undo();
      last = null;
      statuses.set(pending.undoOf, 'undone');
      statuses.set(proposalId, 'applied');
      host.onMessage('Návrh vrácen.');
      return;
    }
    const chosen = pending.select?.(excluded);
    s.batch(
      chosen?.commands ?? pending.commands,
      'Návrh MCP',
      replay(pending.generated ?? [], pending.automation),
    );
    const { commandError: error, project: after } = useProjectStore.getState();
    if (!error && after !== s.project) last = { before: s.project, after, proposalId };
    statuses.set(proposalId, error ? 'failed' : 'applied');
    if (!error && chosen && details?.proposalId === proposalId) details.applied = chosen.count;
    host.onMessage(error || 'Návrh proveden. Všechny změny vrátíš jedním krokem Zpět.');
  }
  function reject(pending: Proposal) {
    if (queue !== pending) return;
    setQueue(null);
    statuses.set(pending.proposalId, 'rejected');
    host.onMessage('Návrh odmítnut.');
  }

  const unsubscribe = useProjectStore.subscribe((state, old) => {
    if (state.project.id !== projectId) host.onProjectClosed();
    else if (state.project !== old.project && queue) {
      statuses.set(queue.proposalId, 'stale');
      setQueue(null);
      host.onMessage('Výkres se změnil. Vyžádej si nový návrh.');
    }
  });
  return {
    handle,
    approve,
    reject,
    get records() {
      return records;
    },
    allowRecords(value: boolean) {
      records = value;
    },
    dispose() {
      disposed = true;
      unsubscribe();
      setQueue(null);
    },
  };
}
export type McpSession = ReturnType<typeof createMcpSession>;
