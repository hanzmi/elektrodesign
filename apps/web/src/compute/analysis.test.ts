import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { type Id, type Project, createSeededIdGenerator, execute } from '@ed/core';
import { proposeRoutes, routeAll } from '@ed/electrical';
import { moveDevice, removeDevice, removeRouteEdge } from '@ed/geometry';
import { beforeAll, describe, expect, it } from 'vitest';
import { largeHouse } from '../../../../tools/perf/large-house';
import { routedFor, routingOptionsFor, tableFor } from '../editor/routing';
import { type AnalysisInput, type AnalysisWorker, createAnalysis } from './analysis';
import { type AnalysisRequest, Mirror, createAnalyzer, deltaOf, findingsOf } from './engine';
import { startRoutePlan } from './routePlan';

const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const limits = { ledReservePct: 10, maxRcdCircuits: 6 };
const inputOf = (project: Project): AnalysisInput => ({
  project,
  byCode,
  limits,
  opts: routingOptionsFor(byCode, project.rulesProfile, 10, 6),
});
const ctx = { ids: createSeededIdGenerator(5), actor: 'user' as const };
const deviceOf = (p: Project) => Object.values(p.devices).at(-1)!;
const moved = (p: Project, dx: number) => {
  const d = deviceOf(p);
  if (d.placement.kind !== 'free') throw new Error('volně');
  const placement = { ...d.placement, x: d.placement.x + dx };
  return execute(p, moveDevice({ id: d.id, placement }), ctx).state;
};

let house: Project;
beforeAll(() => {
  house = largeHouse({ floors: 1, cols: 2, rows: 2, devicesPerFloor: 30, routeStepMm: 2000 });
});

/** Worker v témže vlákně; zprávy projdou strukturovaným klonem jako v prohlížeči. */
function fakeWorker() {
  const sent: AnalysisRequest[] = [];
  const worker: AnalysisWorker = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    terminate: () => {},
    postMessage: (m: AnalysisRequest) => {
      sent.push(m);
      void analyze(structuredClone(m));
    },
  };
  const analyze = createAnalyzer((r) =>
    worker.onmessage?.({ data: structuredClone(r) } as MessageEvent),
  );
  return { worker, sent };
}
const settled = async (check: () => void) => {
  await expect.poll(() => (check(), true)).toBe(true);
};

describe('přenos projektu do workeru', () => {
  it('po posunu pošle jen prvky a nezměněným kolekcím nechá identitu', () => {
    const next = moved(house, 10);
    const delta = deltaOf(inputOf(house), inputOf(next));
    expect(Object.keys(delta.changed)).toEqual(['devices']);
    expect(delta.items).toBeNull();
    const mirror = new Mirror();
    const first = mirror.apply(structuredClone(deltaOf(null, inputOf(house)))).project;
    const second = mirror.apply(structuredClone(delta)).project;
    expect(second).toEqual(next);
    expect(second.routeEdges).toBe(first.routeEdges);
  });

  it('odebere klíč, který v novém stavu není', () => {
    const rest: Project = { ...house };
    delete rest.materialPricesCzk;
    const mirror = new Mirror();
    mirror.apply(deltaOf(null, inputOf({ ...rest, materialPricesCzk: { a: 1 } })));
    const { project } = mirror.apply(
      deltaOf(inputOf({ ...rest, materialPricesCzk: { a: 1 } }), inputOf(rest)),
    );
    expect(project).not.toHaveProperty('materialPricesCzk');
  });
});

describe('přepočet ve workeru', () => {
  it('dá po úpravách stejné kabely, tabulku a nálezy jako hlavní vlákno', async () => {
    const { worker } = fakeWorker();
    const analysis = createAnalysis(() => worker);
    const edge = Object.keys(house.routeEdges)[0] as Id;
    const states = [house, moved(house, 500)];
    states.push(execute(states[1]!, removeRouteEdge({ id: edge }), ctx).state);
    states.push(execute(states[2]!, removeDevice({ id: deviceOf(house).id }), ctx).state);
    for (const p of states) {
      const input = inputOf(p);
      analysis.request(input);
      await settled(() => expect(analysis.state().findings?.project).toBe(p));
      const { cables, table, findings } = analysis.state();
      expect(cables!.value.list).toEqual(routedFor(p, input.opts).list);
      expect(table!.value).toEqual(tableFor(p, input.opts));
      expect(findings!.value).toEqual(findingsOf(p, input.opts, table!.value.rows));
    }
  });

  it('výsledky překonaného stavu zahodí', async () => {
    const { worker, sent } = fakeWorker();
    const seen = new Set<Project>();
    const analysis = createAnalysis(
      () => worker,
      (_, s) => seen.add(s.cables!.project),
    );
    const last = moved(house, 30);
    for (const p of [house, moved(house, 10), last]) analysis.request(inputOf(p));
    expect(sent).toHaveLength(3);
    await settled(() => expect(analysis.state().findings?.project).toBe(last));
    expect([...seen]).toEqual([last]);
    // opožděná odpověď na první stav
    worker.onmessage!({ data: { id: 1, stage: 'cables', value: [] } } as unknown as MessageEvent);
    expect(analysis.state().cables!.project).toBe(last);
    expect(analysis.state().cables!.value.list).not.toEqual([]);
  });

  it('když worker nejde spustit nebo spadne, přejde se na hlavní vlákno', () => {
    const blocked = createAnalysis(() => {
      throw new Error('blokováno');
    });
    blocked.request(inputOf(house));
    expect(blocked.state().failed).toBe(true);
    const { worker } = fakeWorker();
    const broken = createAnalysis(() => worker);
    let notified = 0;
    broken.subscribe(() => notified++);
    broken.request(inputOf(house));
    expect(broken.state().failed).toBe(false);
    worker.onerror!({} as ErrorEvent);
    expect(broken.state().failed).toBe(true);
    expect(notified).toBe(1);
  });
});

describe('návrh tras', () => {
  const silent = () => ({
    postMessage: () => {},
    terminate: () => void ended++,
    onmessage: null as Worker['onmessage'],
    onerror: null as Worker['onerror'],
  });
  let ended = 0;

  it('zrušený návrh worker ukončí a výsledek nepředá', () => {
    const w = silent();
    let results = 0;
    const cancel = startRoutePlan(
      inputOf(house),
      () => results++,
      () => w,
    );
    ended = 0;
    cancel();
    w.onmessage!.call({} as Worker, { data: { plan: {}, cables: [] } } as MessageEvent);
    w.onerror!.call({} as Worker, {} as ErrorEvent);
    expect([ended, results]).toEqual([1, 0]);
  });

  it('bez workeru spočítá návrh i kabely náhledu v hlavním vlákně', () => {
    const small = largeHouse({
      floors: 1,
      cols: 1,
      rows: 1,
      devicesPerFloor: 6,
      routeStepMm: 3000,
    });
    const input = inputOf(small);
    let got = 0;
    startRoutePlan(
      input,
      ({ plan, cables }) => {
        got++;
        const again = proposeRoutes(small, { ...input.opts, ids: createSeededIdGenerator(1) });
        expect(plan.added).toBe(again.added);
        expect(cables).toEqual(routeAll(plan.preview, input.opts));
        // plán musí projít zprávou z workeru
        expect(structuredClone(plan).commands).toEqual(plan.commands);
      },
      () => {
        throw new Error('blokováno');
      },
    );
    expect(got).toBe(1);
  });
});
