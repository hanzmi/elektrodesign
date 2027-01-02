import { professionDefaults, unitProfession, useModules, type ModuleId } from './professions';
import { create } from 'zustand';
import type { Id } from '@ed/core';
import {
  CABLE_SIZING,
  CABLE_TABLE,
  openArea,
  openLighting,
  openModel3,
  showRow,
  useNavStore,
} from './navigate';
import { type HomeView, type MainView, type Tool, useProjectStore } from './store';

/** Akce, které drží hlavní obrazovka; nastaví je při startu. */
export const appActions = {
  save: () => {},
  openFile: () => {},
  wizard: () => {},
};

type FunctionArea =
  | 'water'
  | 'ventilation'
  | 'heating'
  | 'home'
  | 'plan'
  | 'wiring'
  | 'panels'
  | 'network'
  | 'budget'
  | 'site'
  | 'help';
export interface AppFunction {
  /** Stálé označení; ukládá se u oblíbených. */
  id: string;
  /** Oblast z hlavní navigace (`search.area.*`). */
  area: FunctionArea;
  /** Klíč názvu, stejný jako u tlačítka v liště. */
  name: string;
  /** Jednoduchý režim ji má v liště také. */
  simple?: true;
  /** Potřebuje otevřené podlaží. */
  floor?: true;
  run: () => void;
}

const store = () => useProjectStore.getState();
const home = (view: HomeView) => () => store().setHome(view);
const view = (v: MainView) => () => {
  store().setHome(null);
  store().setMainView(v);
};
const tool = (id: Tool) => () => {
  view('plan')();
  if (id === 'route') store().updateSettings({ routePipe: null, routeTargetId: null });
  if (id === 'service') {
    const { active, disabled } = useModules.getState();
    const area = (
      [
        active,
        unitProfession(store().settings.unitKind),
        'water',
        'ventilation',
        'heating',
      ] as const
    ).find((a) => a !== 'plan' && a !== 'wiring' && !disabled.includes(a));
    if (!area) return;
    store().updateSettings(professionDefaults(area, store().settings));
  }
  store().setTool(id);
};
/** Oddíl pohledu Obvody. */
const section = (id: string) => () => {
  view('circuits')();
  showRow(id);
};
/** Okno nad výkresem, které drží lišta. */
const dialog =
  (
    id:
      'services' | 'finishes' | 'roof' | 'constructions' | 'stairs' | 'heat' | 'energy' | 'drawing',
  ) =>
  () => {
    view('plan')();
    useNavStore.setState({ dialog: id });
  };
const functionAreas: Record<string, FunctionArea> = {
  'plan.device': 'wiring',
  'plan.route': 'wiring',
  'plan.riser': 'wiring',
  'plan.lighting': 'wiring',
  'plan.earthing': 'wiring',
  'plan.energy': 'wiring',
  'plan.heat': 'heating',
};
const f = (
  id: string,
  name: string,
  run: () => void,
  extra: Pick<AppFunction, 'simple' | 'floor'> = {},
): AppFunction => ({
  id,
  area: functionAreas[id] ?? (id.split('.')[0] as FunctionArea),
  name,
  run,
  ...extra,
});
const BOTH = { simple: true } as const;

/**
 * Funkce hlavní navigace na jednom místě: spouští je lišta, hledání Ctrl+K i oblíbené. Dřívější
 * názvy a synonyma jsou v překladech pod `search.words`.
 */
export const FUNCTIONS: readonly AppFunction[] = [
  f('home.files', 'home.files', home('files'), BOTH),
  f('home.new', 'setup.title', () => appActions.wizard(), BOTH),
  f('home.open', 'action.open', () => appActions.openFile(), BOTH),
  f('home.save', 'action.save', () => appActions.save(), BOTH),
  f('home.import', 'home.import', home('import'), BOTH),
  f('home.export', 'home.export', home('export'), BOTH),
  f('home.settings', 'home.settings', home('settings'), BOTH),
  f('plan.select', 'tool.select', tool('select'), BOTH),
  f('plan.wall', 'tool.wall', tool('wall'), BOTH),
  f('plan.opening', 'tool.opening', tool('opening'), BOTH),
  f('plan.room', 'tool.room', tool('room'), BOTH),
  f('plan.equipment', 'tool.equipment', tool('equipment'), BOTH),
  f('plan.device', 'tool.device', tool('device'), BOTH),
  f('plan.route', 'tool.route', tool('route')),
  f('plan.riser', 'tool.riser', tool('riser')),
  f('plan.protect', 'tool.protect', tool('protect')),
  f('plan.service', 'tool.service', tool('service')),
  f('plan.lighting', 'related.lightingButton', () => openLighting(), {
    simple: true,
    floor: true,
  }),
  f('plan.model3', 'model3.open', () => openModel3(), { simple: true, floor: true }),
  f(
    'plan.floor',
    'floor.settings',
    () => {
      view('plan')();
      useNavStore.setState({ floorSettings: true });
    },
    { simple: true, floor: true },
  ),
  f(
    'plan.fit',
    'setup.fit',
    () => {
      view('plan')();
      store().requestFit();
    },
    BOTH,
  ),
  f('plan.services', 'services.open', dialog('services'), BOTH),
  f('plan.heat', 'heat.title', dialog('heat'), BOTH),
  f('plan.foundation', 'foundation.title', view('foundation'), BOTH),
  f('plan.plot', 'plot.title', view('plot'), BOTH),
  f('plan.drawings', 'drawingSet.title', view('drawings'), BOTH),
  f('plan.roof', 'roof.title', dialog('roof'), BOTH),
  f('plan.constructions', 'construction.title', dialog('constructions'), BOTH),
  f('plan.stairs', 'stairs.title', dialog('stairs'), BOTH),
  f('plan.finishes', 'finish.title', dialog('finishes'), BOTH),
  f('plan.energy', 'energy.open', dialog('energy')),
  f('plan.earthing', 'earthing.open', view('earthing')),
  f('plan.drawing', 'setup.drawing', dialog('drawing'), { simple: true, floor: true }),
  f('wiring.topology', 'view.topology', view('topology')),
  f('wiring.circuits', 'view.circuits', view('circuits')),
  f('wiring.cableTable', 'cables.title', section(CABLE_TABLE)),
  f('wiring.sizing', 'sizing.title', section(CABLE_SIZING)),
  f('wiring.cables', 'view.cables', view('cables')),
  f('wiring.knx', 'view.knx', view('knx')),
  f(
    'wiring.propose',
    'proposal.open',
    () => {
      store().setHome(null);
      store().setProposalOpen(true);
    },
    BOTH,
  ),
  f(
    'wiring.routes',
    'autoRoute.open',
    () => {
      store().setHome(null);
      store().setAutoRouteOpen(true);
    },
    BOTH,
  ),
  f('panels.panel', 'view.panel', view('panel')),
  f('panels.export', 'home.panelExport', () => {
    store().setExportPanel(store().panelViewId);
    store().setHome('export');
  }),
  f('network.rack', 'view.rack', view('rack')),
  f('network.alarm', 'view.alarm', view('alarm')),
  ...(['summary', 'procurement', 'invoices'] as const).map((tab) =>
    f(
      `budget.${tab}`,
      tab === 'summary' ? 'budget.title' : `budget.${tab}`,
      () => openArea({ kind: 'budget', tab, scope: 'all' }),
      BOTH,
    ),
  ),
  f('budget.actual', 'budget.actual', () => openArea({ kind: 'site', tab: 'costs' }), BOTH),
  f('site.manage', 'manage.title', () => openArea({ kind: 'site' }), BOTH),
  f('site.tenders', 'tender.title', () => openArea({ kind: 'site', tab: 'tenders' }), BOTH),
  f('site.defects', 'defect.title', () => openArea({ kind: 'site', tab: 'defects' }), BOTH),
  f('site.care', 'care.title', () => openArea({ kind: 'site', tab: 'care' }), BOTH),
  f('site.contacts', 'contact.title', () => openArea({ kind: 'site', tab: 'contacts' }), BOTH),
  f('site.contracts', 'contract.title', () => openArea({ kind: 'site', tab: 'contracts' }), BOTH),
  f('site.diary', 'diary.window', () => openArea({ kind: 'site', tab: 'entries' }), BOTH),
  f('help.findings', 'findings.title', () => store().setFindingsOpen(true), BOTH),
  f('help.help', 'help.title', () => store().setHelpOpen(true), BOTH),
];
/** Kam se při redesignu přesunuly dřívější cesty (`help.moved.*`), pro záložku Nápověda → Kde to je teď. */
export const MOVED = [
  ['library', 'home.files'],
  ['edc', 'home.files'],
  ['imports', 'home.import'],
  ['exports', 'home.export'],
  ['mode', 'home.settings'],
  ['mcp', 'home.settings'],
  ['floors', 'plan.drawing'],
  ['lighting', 'plan.lighting'],
  ['model3', 'plan.model3'],
  ['topology', 'wiring.topology'],
  ['panelCircuits', 'wiring.circuits'],
  ['cables', 'wiring.cableTable'],
  ['knx', 'wiring.knx'],
  ['propose', 'wiring.propose'],
  ['routes', 'wiring.routes'],
  ['panel', 'panels.panel'],
  ['schemas', 'panels.export'],
  ['rack', 'network.rack'],
  ['bom', 'budget.summary'],
  ['diary', 'site.diary'],
] as const;
export const functionById = new Map(FUNCTIONS.map((x) => [x.id, x]));
export const runFunction = (id: string) => functionById.get(id)!.run();

export function availableFunction(x: AppFunction, disabled: ModuleId[]) {
  if (x.area === 'home' || x.area === 'help') return true;
  if (x.id === 'plan.services' || x.id === 'plan.service')
    return (
      !disabled.includes('water') ||
      !disabled.includes('ventilation') ||
      !disabled.includes('heating')
    );
  // Rozpočet je část Řízení, slaboproud a rozvaděče patří k Elektro
  if (x.area === 'budget') return !disabled.includes('site');
  return !disabled.includes(x.area === 'network' || x.area === 'panels' ? 'wiring' : x.area);
}

/** Proč funkci teď nejde spustit (klíč překladu); null = jde. */
export function functionRefusal(
  x: AppFunction,
  at: { simple: boolean; floorId: Id | null },
): string | null {
  if (!availableFunction(x, useModules.getState().disabled)) return 'modules.off';
  if (at.simple && !x.simple) return 'search.fullOnly';
  return x.floor && !at.floorId ? 'search.noFloor' : null;
}

/** Oblíbené funkce. Platí v tomto prohlížeči, do projektu se neukládají. */
const KEY = 'ed.functions.pinned';
/** Co se přečte z úložiště; neznámé a opakované funkce vynechá. */
export function readPins(raw: string | null): string[] {
  try {
    const data: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(data)) return [...new Set(data)].filter((id) => functionById.has(id));
  } catch {
    /* poškozený zápis = bez oblíbených */
  }
  return [];
}
const load = () => {
  try {
    return readPins(localStorage.getItem(KEY));
  } catch {
    return [];
  }
};
export const usePins = create<{ pins: string[] }>(() => ({ pins: load() }));
function setPins(pins: string[]) {
  usePins.setState({ pins });
  try {
    localStorage.setItem(KEY, JSON.stringify(pins));
  } catch {
    /* Volba platí pro tuto relaci. */
  }
}
export function togglePin(id: string) {
  const { pins } = usePins.getState();
  setPins(pins.includes(id) ? pins.filter((x) => x !== id) : [...pins, id]);
}
/** Posune oblíbenou funkci o jedno místo; na kraji nic nezmění. */
export function movePin(id: string, by: -1 | 1) {
  const pins = [...usePins.getState().pins];
  const from = pins.indexOf(id);
  let to = from + by;
  while (
    to >= 0 &&
    to < pins.length &&
    !availableFunction(functionById.get(pins[to]!)!, useModules.getState().disabled)
  )
    to += by;
  if (from < 0 || to < 0 || to >= pins.length) return;
  pins.splice(to, 0, ...pins.splice(from, 1));
  setPins(pins);
}
