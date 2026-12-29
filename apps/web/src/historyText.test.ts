import { readFileSync, readdirSync } from 'node:fs';
import { type HistoryEntry, addFloor, isCommandRegistered, renameProject } from '@ed/core';
import '@ed/electrical';
import '@ed/lowvoltage';
import '@ed/services';
import { beforeEach, expect, it } from 'vitest';
import { MCP_STEP, historyName, historyParts } from './historyText';
import i18n from './i18n';
import { useProjectStore } from './store';

const root = new URL('../../../packages/', import.meta.url);
/** Všechny příkazy ze zdrojů, aby nový příkaz bez názvu test shodil. */
const types = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((f) => /src[\\/].*\.ts$/.test(f) && !/node_modules|\.test\./.test(f))
  .flatMap((f) => [
    ...readFileSync(new URL(f.replaceAll('\\', '/'), root), 'utf8').matchAll(
      /defineCommand(?:<[\s\S]*?>)?\(\s*'([^']+)'/g,
    ),
  ])
  .map((m) => m[1]!);
const store = () => useProjectStore.getState();

beforeEach(() => i18n.changeLanguage('cs'));

it('každý příkaz má v historii český název', () => {
  expect(types.length).toBeGreaterThan(150);
  for (const type of types) {
    expect(isCommandRegistered(type), type).toBe(true);
    expect(i18n.exists(`history.command.${type}`), type).toBe(true);
  }
});

it('název kroku: druh s počtem, návrh svým jménem a obsahem', () => {
  const step = (label: string, commands: HistoryEntry['commands']): HistoryEntry => ({
    label,
    commands,
    at: 0,
    patches: [],
    inversePatches: [],
  });
  const five = step('device.remove', [{ type: 'device.remove', count: 5 }]);
  expect(historyName(five)).toBe('Smazat prvek (5×)');
  expect(historyParts(five)).toEqual([]);
  const mcp = step(MCP_STEP, [
    { type: 'device.place', count: 2 },
    { type: 'connection.set', count: 1 },
  ]);
  expect(historyName(mcp)).toBe('Schválený návrh MCP');
  expect(historyParts(mcp)).toEqual(['Vložit prvek (2×)', 'Připojit prvek']);
  expect(historyName(step('Import půdorysu', []))).toBe('Import půdorysu');
});

it('změny pohledu a výběru historii neplní', () => {
  store().dispatch(addFloor({ name: 'Přízemí' }));
  store().dispatch(renameProject({ name: 'Dům' }));
  const { history } = store();
  const depth = history.undoDepth;
  store().setMainView('cables');
  store().setMainView('plan');
  store().setTool('wall');
  store().updateSettings({ showRoutes: false, hiddenGroups: ['lights'] });
  store().requestFit();
  store().select({ kind: 'room', id: 'x' as never });
  store().setHome('export');
  expect(history.undoDepth).toBe(depth);
  expect(historyName(history.past.at(-1)!)).toBe('Přejmenovat projekt');
});
