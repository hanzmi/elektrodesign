import 'fake-indexeddb/auto';
import { readFileSync, readdirSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { type Project, SCHEMA_VERSION, renameProject, execute } from '@ed/core';
import { cableTable, collectFindings } from '@ed/electrical';
import { compareProjects, loadEdc, migrateProject, parseProject } from '@ed/io';
import { loadBuiltinProfile } from '@ed/rules';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userCtx } from './store';

const fixture = (path: string) => new URL('../../../fixtures/' + path, import.meta.url);
const reference = () => loadEdc(readFileSync(fixture('m4/reference.edc'))).project;
const rename = (p: Project, name: string) => execute(p, renameProject({ name }), userCtx).state;

/** Nové načtení stránky: moduly ztratí stav, databáze zůstane. */
async function reload() {
  vi.resetModules();
  const [autosave, backups, { openDb }] = await Promise.all([
    import('./autosave'),
    import('./backups'),
    import('./db'),
  ]);
  return { ...autosave, ...backups, db: openDb() };
}
type App = Awaited<ReturnType<typeof reload>>;
const setCurrent = (app: App, project: unknown) =>
  app.db.autosave.put({
    key: 'current',
    project: project as Project,
    assets: {},
    savedAt: '2026-01-01T00:00:00Z',
  });
/** Zápisy do vybraných tabulek selžou, dokud je funkce vrací true. */
function failPut(fails: (table: string) => boolean, name = 'QuotaExceededError') {
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: InstanceType<typeof IDBObjectStore>,
    ...args: Parameters<typeof put>
  ) {
    if (fails(this.name)) throw new DOMException('Selhalo', name);
    return put.apply(this, args);
  });
}

let app: App;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  app = await reload();
  // Dexie si továrnu pamatuje z prvního importu
  app.db.close();
  await app.db.delete();
  app = await reload();
});
afterEach(() => vi.restoreAllMocks());

const underlayed = (p: Project): Project => {
  const id = p.floorOrder[0]!;
  return parseProject({
    ...p,
    floors: {
      ...p.floors,
      [id]: {
        ...p.floors[id]!,
        underlay: {
          assetId: 'plan.pdf',
          kind: 'pdf',
          page: 1,
          crop: null,
          mmPerUnit: 10,
          locked: false,
          offsetMm: { x: 0, y: 0 },
          rotationDeg: 0,
          opacity: 0.5,
          visible: true,
        },
      },
    },
  });
};

describe('obnova', () => {
  it('po poškození uloženého projektu vrátí referenční dům včetně vazeb, délek, nálezů a zámků', async () => {
    const p = reference();
    const lockedId = Object.values(p.devices)[0]!.id;
    const locked = {
      ...p,
      devices: { ...p.devices, [lockedId]: { ...p.devices[lockedId]!, locked: true } },
    };
    expect((await app.loadAutosave()).status).toBe('empty');
    await app.autoBackup(await app.saveDocument({ project: locked, assets: {} }));
    const broken = { ...locked, devices: { nic: { rozbito: true } } };
    await setCurrent(app, broken);

    app = await reload();
    expect(await app.loadAutosave()).toEqual({
      status: 'unreadable',
      projectId: p.id,
      name: p.name,
    });
    const latest = (await app.latestUsableBackup(p.id))!;
    const { project, missing } = await app.readBackup(latest.key);
    expect(missing).toEqual([]);
    expect(project).toEqual(locked);
    expect(compareProjects(locked, project)).toEqual([]);
    const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
    const opts = { itemOf, profile: loadBuiltinProfile('CZ-2026-12') };
    expect(cableTable(project, opts)).toEqual(cableTable(locked, opts));
    expect(collectFindings(project, opts)).toEqual(collectFindings(locked, opts));

    // obnova originál nepřepíše: nečitelná data zůstala beze změny mezi zálohami
    await app.saveDocument({ project, assets: {} });
    const raw = (await app.listBackups(p.id)).find((b) => b.reason === 'unreadable')!;
    const { unpackEdc } = await import('@ed/io');
    expect(unpackEdc((await app.exportBackup(raw.key)).bytes).raw).toEqual(broken);
    await expect(app.readBackup(raw.key)).rejects.toThrow();
  });

  it('obnovená záloha se otevře vedle dosavadní stavby a tu lze znovu otevřít', async () => {
    const p = reference();
    await app.loadAutosave();
    await app.saveDocument({ project: p, assets: {} });
    const backup = await app.createBackup({ project: p, assets: {} }, 'manual');
    const later = rename(p, 'Pozdější stav');
    const { project } = await app.readBackup(backup.key);
    await app.saveDocument({ project: later, assets: {} }, { project, assets: {} });
    const [card] = await app.listProjects();
    expect(card!.name).toBe('Pozdější stav');
    expect((await app.saveDocument({ project, assets: {} }, card!.key)).project).toEqual(later);
  });

  it.each(readdirSync(fixture('edc')).filter((f) => f.endsWith('.json')))(
    'starší uložený projekt %s se převede a záloha se s ním shoduje',
    async (file) => {
      const old = JSON.parse(readFileSync(new URL(file, fixture('edc/')), 'utf8'));
      const expected = parseProject(migrateProject(old));
      await setCurrent(app, old);
      const saved = await app.loadAutosave();
      expect(saved).toMatchObject({ status: 'ok', doc: { project: expected } });
      const meta = await app.createBackup({ project: expected, assets: {} }, 'manual');
      expect((await app.readBackup(meta.key)).project).toEqual(expected);
    },
  );

  it('záloha uložená starší verzí aplikace se při obnově převede', async () => {
    const old = JSON.parse(readFileSync(fixture('edc/v12-panel.project.json'), 'utf8'));
    const { packEdc } = await import('@ed/io');
    const meta = await app.createBackup({ project: reference(), assets: {} }, 'manual');
    const data = packEdc(old);
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', data as BufferSource)).toString(
      'hex',
    );
    await app.db.backupData.put(data, meta.key);
    await app.db.backups.put({ ...meta, hash });
    const { project } = await app.readBackup(meta.key);
    expect(project.schemaVersion).toBe(SCHEMA_VERSION);
    expect(project).toEqual(parseProject(migrateProject(old)));
  });
});

describe('poškozená data', () => {
  it('poškozenou zálohu odmítne a nabídne starší', async () => {
    const p = reference();
    const doc = (name: string) => ({ project: rename(p, name), assets: {} });
    const old = await app.createBackup(doc('Starší'), 'auto', new Date('2026-01-01T10:00:00Z'));
    const bad = await app.createBackup(doc('Novější'), 'auto', new Date('2026-01-02T10:00:00Z'));
    const data = (await app.db.backupData.get(bad.key))!.slice();
    data[data.length >> 1]! ^= 0xff;
    await app.db.backupData.put(data, bad.key);
    await expect(app.readBackup(bad.key)).rejects.toThrow(app.DamagedBackup);
    expect((await app.latestUsableBackup(p.id))?.key).toBe(old.key);
  });

  it('druhý nečitelný projekt nepřepíše první a opakovaný start nepřidá kopii', async () => {
    for (const name of ['První', 'Druhý', 'Druhý']) {
      await setCurrent(app, { schemaVersion: 2, name, broken: true });
      app = await reload();
      expect((await app.loadAutosave()).status).toBe('unreadable');
    }
    expect((await app.listBackups()).map((b) => b.name).sort()).toEqual(['Druhý', 'První']);
  });

  it('nečitelný projekt, který nejde odložit, nic nepřepíše', async () => {
    const broken = { schemaVersion: 2, broken: true };
    await setCurrent(app, broken);
    app = await reload();
    let down = true;
    failPut((table) => down && table === 'backups');
    expect((await app.loadAutosave()).status).toBe('unreadable');
    await expect(app.saveDocument({ project: reference(), assets: {} })).rejects.toThrow();
    expect((await app.db.autosave.get('current'))!.project).toEqual(broken);
    // po uvolnění úložiště se nejdřív odloží a teprve pak uloží nový
    down = false;
    await app.saveDocument({ project: reference(), assets: {} });
    expect((await app.db.autosave.get('unreadable'))!.project).toEqual(broken);
    expect(await app.listBackups()).toHaveLength(1);
  });

  it('nenačitelný stav při práci nejdřív schová poslední funkční verzi', async () => {
    const p = reference();
    await app.loadAutosave();
    await app.saveDocument({ project: p, assets: {} });
    const broken = { ...p, voltageV: 'nesmysl' } as unknown as Project;
    expect((await app.saveDocument({ project: broken, assets: {} })).readable).toBe(false);
    const [backup] = await app.listBackups(p.id);
    expect((await app.readBackup(backup!.key)).project).toEqual(p);
    await expect(app.createBackup({ project: broken, assets: {} }, 'manual')).rejects.toThrow();
  });

  it('poškozenou stavbu z Moje stavby neotevře a nesmaže', async () => {
    await app.loadAutosave();
    const p = reference();
    await app.saveDocument({ project: p, assets: {} }, { project: rename(p, 'Druhá'), assets: {} });
    const [card] = await app.listProjects();
    await app.db.documents.put(
      { project: { broken: true } as unknown as Project, assets: {} },
      card!.key,
    );
    await expect(app.saveDocument({ project: p, assets: {} }, card!.key)).rejects.toThrow(
      app.UnreadableProject,
    );
    expect(await app.db.documents.get(card!.key)).toBeDefined();
    expect(await app.listProjects()).toHaveLength(1);
  });
});

describe('výpadek úložiště', () => {
  it('chyba zápisu zachová poslední uloženou verzi i zálohu', async () => {
    const p = reference();
    await app.loadAutosave();
    await app.autoBackup(await app.saveDocument({ project: p, assets: {} }));
    failPut((table) => table === 'autosave');
    await expect(app.saveDocument({ project: rename(p, 'Nová'), assets: {} })).rejects.toThrow();
    vi.restoreAllMocks();
    app = await reload();
    expect(await app.loadAutosave()).toMatchObject({ status: 'ok', doc: { project: p } });
    expect((await app.readBackup((await app.listBackups())[0]!.key)).project).toEqual(p);
  });

  it('chyba zálohy neohrozí uložení a nenechá půlku zálohy', async () => {
    const p = reference();
    await app.loadAutosave();
    failPut((table) => table === 'backups');
    const doc = await app.saveDocument({ project: p, assets: {} });
    await expect(app.autoBackup(doc)).rejects.toThrow();
    expect(await app.db.backupData.count()).toBe(0);
    expect((await app.db.autosave.get('current'))!.project).toEqual(p);
  });

  it('nečitelné úložiště nehlásí jako prázdné a po zotavení ho nepřepíše', async () => {
    const p = reference();
    await setCurrent(app, p);
    app = await reload();
    const get = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(() => {
      throw new DOMException('Selhalo', 'UnknownError');
    });
    expect(await app.loadAutosave()).toEqual({ status: 'unavailable' });
    get.mockRestore();
    await expect(app.saveDocument({ project: rename(p, 'Prázdný'), assets: {} })).rejects.toThrow(
      app.StaleProject,
    );
    expect((await app.db.autosave.get('current'))!.project).toEqual(p);
  });

  it('plné úložiště uvolní starší průběžné zálohy a uloží práci', async () => {
    const p = reference();
    await app.loadAutosave();
    for (const day of [1, 2, 3])
      await app.createBackup(
        { project: rename(p, 'Den ' + day), assets: {} },
        'auto',
        new Date(Date.UTC(2026, 0, day)),
      );
    let full = true;
    failPut((table) => table === 'autosave' && full && !(full = false));
    await app.saveDocument({ project: p, assets: {} });
    expect((await app.db.autosave.get('current'))!.project).toEqual(p);
    expect((await app.listBackups()).map((b) => b.name)).toEqual(['Den 3']);
  });
});

describe('přílohy a historie', () => {
  it('podklad je uložený jednou, obnoví se a uklidí s poslední zálohou', async () => {
    const p = underlayed(reference());
    const assets = { 'plan.pdf': new Uint8Array([1, 2, 3]), 'nepouzity.pdf': new Uint8Array([9]) };
    const a = await app.createBackup({ project: p, assets }, 'manual');
    const b = await app.createBackup({ project: rename(p, 'B'), assets }, 'manual');
    expect(await app.db.backupAssets.count()).toBe(1);
    const loaded = await app.readBackup(b.key);
    expect(Object.keys(loaded.assets)).toEqual(['plan.pdf']);
    expect([...loaded.assets['plan.pdf']!]).toEqual([1, 2, 3]);
    const file = loadEdc((await app.exportBackup(a.key)).bytes);
    expect(file.project).toEqual(p);
    expect([...file.assets['plan.pdf']!]).toEqual([1, 2, 3]);
    await app.deleteBackup(a.key);
    expect(await app.db.backupAssets.count()).toBe(1);
    await app.deleteBackup(b.key);
    expect(await app.db.backupAssets.count()).toBe(0);
  });

  it('chybějící i poškozenou přílohu ohlásí a projekt obnoví', async () => {
    const p = underlayed(reference());
    const meta = await app.createBackup(
      { project: p, assets: { 'plan.pdf': new Uint8Array([1, 2, 3]) } },
      'manual',
    );
    const [hash] = Object.values(meta.assets);
    await app.db.backupAssets.put(new Uint8Array([6]), hash!);
    expect(await app.readBackup(meta.key)).toMatchObject({ missing: ['plan.pdf'], project: p });
    await app.db.backupAssets.clear();
    expect(await app.readBackup(meta.key)).toMatchObject({ missing: ['plan.pdf'], project: p });
  });

  it('beze změny nezaloží další verzi a ruční záloha shodný stav připne', async () => {
    const doc = { project: reference(), assets: {} };
    const now = new Date('2026-01-01T10:00:00Z');
    const auto = (await app.autoBackup(doc, now))!;
    expect(await app.autoBackup(doc, new Date('2026-01-01T10:05:00Z'))).toBeNull();
    expect((await app.autoBackup(doc, new Date('2026-01-01T11:00:00Z')))?.key).toBe(auto.key);
    expect(await app.createBackup(doc, 'manual')).toMatchObject({
      key: auto.key,
      reason: 'manual',
    });
    expect(await app.listBackups()).toHaveLength(1);
  });
});

describe('MCP bez DOM', () => {
  const itemOf = () => null;
  it('vypíše a porovná zálohy otevřeného projektu, cizí odmítne a čtením nic nezmění', async () => {
    const { runFeature } = await import('./mcpHandlers');
    const p = reference();
    const meta = await app.createBackup({ project: p, assets: {} }, 'manual');
    const foreign = await app.createBackup(
      { project: { ...p, id: Object.keys(p.devices)[0] as Project['id'] }, assets: {} },
      'manual',
    );
    const before = await app.db.backups.toArray();
    expect(await runFeature('list_backups', p, itemOf, {})).toMatchObject({
      total: 1,
      items: [{ backupId: meta.key, reason: 'manual', devices: 11 }],
    });
    const read = (project: Project, backupId: string) =>
      runFeature('compare_backup', project, itemOf, { backupId }) as Promise<unknown>;
    expect(await read(p, meta.key)).toMatchObject({ identical: true, diff: [] });
    expect(await read({ ...p, connections: {} }, meta.key)).toMatchObject({
      identical: false,
      diff: [{ group: 'links', removed: 0, changed: 0 }],
    });
    await expect(read(p, foreign.key)).rejects.toThrow('Neznámá záloha');
    expect(await app.db.backups.toArray()).toEqual(before);
  });

  it('návrh obnovy ani zálohy nic neprovede před schválením a vrátí se zálohou před obnovou', async () => {
    const { runFeature } = await import('./mcpHandlers');
    const p = reference();
    await app.loadAutosave();
    await app.saveDocument({ project: p, assets: {} });
    let open = rename(p, 'Rozpracováno');
    app.backupActions.create = async () => {
      await app.createBackup({ project: open, assets: {} }, 'manual');
    };
    app.backupActions.restore = async (key) => {
      const { project } = await app.readBackup(key);
      await app.createBackup({ project: open, assets: {} }, 'restore');
      open = (await app.saveDocument({ project: open, assets: {} }, { project, assets: {} }))
        .project;
    };
    const meta = await app.createBackup({ project: p, assets: {} }, 'manual');
    const later = open;
    const next = await runFeature('preview_restore_backup', open, itemOf, { backupId: meta.key });
    expect(next).toMatchObject({ project: open, commands: [] });
    expect(next.lines.join()).toContain('Nastavení');
    expect(open).toBe(later);
    expect(await app.listBackups()).toHaveLength(1);
    await next.perform!();
    expect(open).toEqual(p);
    const undo = (await app.listBackups()).find((b) => b.reason === 'restore')!;
    const back = await runFeature('preview_restore_backup', open, itemOf, { backupId: undo.key });
    await back.perform!();
    expect(open).toEqual(later);

    const create = runFeature('preview_create_backup', open, itemOf, {});
    const count = (await app.listBackups()).filter((b) => b.reason === 'manual').length;
    expect(count).toBe(1);
    await create.perform!();
    expect((await app.listBackups()).filter((b) => b.reason === 'manual')).toHaveLength(2);
  });
});

describe('kopie stejné stavby', () => {
  it('najde odložené kopie i s kartou ze starší verze aplikace', async () => {
    await app.loadAutosave();
    const project = reference();
    await app.saveDocument({ project, assets: {} });
    expect(await app.copiesOf(project.id)).toEqual([]);
    await app.saveDocument({ project, assets: {} }, { project, assets: {} });
    const [key] = await app.copiesOf(project.id);
    expect(key).toBeTruthy();
    await app.db.cards.update(key!, { projectId: undefined });
    expect((await app.db.cards.get(key!))!.projectId).toBeUndefined();
    expect(await app.copiesOf(project.id)).toEqual([key]);
    expect(await app.copiesOf('jina')).toEqual([]);
  });
});
