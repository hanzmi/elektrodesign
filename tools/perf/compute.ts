/** Měření výpočtů v Node: `pnpm perf`. Časy v ms jen vypíše, nic nehlídá. */
import {
  cableTable,
  collectFindings,
  proposeRoutes,
  proposeWiring,
  routeAll,
} from '../../packages/electrical/src/index';
import { type Project, createSeededIdGenerator, execute } from '../../packages/core/src/index';
import { moveDevice } from '../../packages/geometry/src/index';
import { loadEdc, parseProject, saveEdc } from '../../packages/io/src/index';
import { loadBuiltinProfile } from '../../packages/rules/src/index';
import { type HouseSize, SIZES, itemOf, largeHouse } from './large-house';

const RUNS = 3;
const round = (ms: number) => Math.round(ms * 10) / 10;
function once(fn: () => unknown): number {
  const t = performance.now();
  fn();
  return round(performance.now() - t);
}
/** Medián po jednom zahřívacím průchodu; každý průchod dostane pořadí. */
function median(fn: (run: number) => unknown): number {
  fn(0);
  const times = Array.from({ length: RUNS }, (_, i) => once(() => fn(i + 1)));
  return times.sort((a, b) => a - b)[RUNS >> 1]!;
}

const args = process.argv.slice(2);
/** Návrh tras trvá u velikosti `limit` minuty, proto jen na vyžádání. */
const withRoutes = args.includes('--navrh-tras');
const wanted = args.filter((a) => !a.startsWith('--'));
for (const [name, size] of Object.entries(SIZES) as [string, HouseSize][]) {
  if (wanted.length && !wanted.includes(name)) continue;
  const p = largeHouse(size);
  const opts = { itemOf, profile: loadBuiltinProfile(p.rulesProfile) };
  const last = Object.values(p.devices).at(-1)!;
  const at = last.placement;
  if (at.kind !== 'free') throw new Error('volné umístění');
  const ctx = { ids: createSeededIdGenerator(1), actor: 'user' as const };
  const move = (from: Project, dx: number) =>
    execute(from, moveDevice({ id: last.id, placement: { ...at, x: at.x + dx } }), ctx).state;
  // Mezipaměti drží výsledek pro daný stav, proto se počítá vždy nad stavem po dalším posunu.
  const states = Array.from({ length: RUNS + 1 }, (_, i) => move(p, 10 * (i + 1)));
  const routed = new Map<number, ReturnType<typeof routeAll>>();
  const bytes = saveEdc(p);
  console.table({
    [name]: {
      prvky: Object.keys(p.devices).length,
      hrany: Object.keys(p.routeEdges).length,
      'příkaz posunu': median((i) => move(p, i + 1)),
      trasy: median((i) => routed.set(i, routeAll(states[i]!, opts))),
      tabulka: median((i) => cableTable(states[i]!, opts, routed.get(i)!)),
      kontroly: median((i) => collectFindings(states[i]!, opts)),
      'ověření schématu': median((i) => parseProject(states[i]!)),
      'kopie dat': median((i) => structuredClone(states[i]!)),
      'otevření .edc': median(() => loadEdc(bytes)),
      'návrh zapojení': once(() =>
        proposeWiring(p, { ...opts, ids: createSeededIdGenerator(2), functionName: (f) => f }),
      ),
      ...(withRoutes
        ? {
            'návrh tras': once(() =>
              proposeRoutes(p, { ...opts, ids: createSeededIdGenerator(3) }),
            ),
          }
        : {}),
    },
  });
}
