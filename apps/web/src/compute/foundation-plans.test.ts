import { afterEach, expect, it, vi } from 'vitest';
import { FEZN } from '../../../../fixtures/foundation/house-a';
import { buildHouseB } from '../../../../fixtures/foundation/house-b';
import { startEarthCut } from './earthCut';
import { startMeshPlan } from './mesh';

const p = buildHouseB();
const before = JSON.stringify(p);
const starts: [string, (done: (v: unknown) => void) => () => void][] = [
  ['síť', (done) => startMeshPlan(p, p.foundation!.meshes[0]!.id, done)],
  ['pásovina', (done) => startEarthCut(p, FEZN, done)],
];
class FakeWorker {
  static last: FakeWorker;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    FakeWorker.last = this;
  }
}
afterEach(() => vi.unstubAllGlobals());

it.each(starts)('%s: zrušený výpočet skončí a pozdní odpověď nic nepředá', (_, start) => {
  vi.stubGlobal('Worker', FakeWorker);
  const done = vi.fn();
  const stop = start(done);
  const old = FakeWorker.last;
  stop();
  expect(old.terminate).toHaveBeenCalled();
  // novější zadání spustí vlastní výpočet, odpověď na staré ho nepřepíše
  const next = vi.fn();
  start(next);
  old.onmessage?.({ data: { proposal: { variants: ['staré'] } } });
  old.onerror?.();
  expect(done).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
  FakeWorker.last.onmessage?.({ data: { proposal: { variants: ['nové'] } } });
  expect(next.mock.calls).toEqual([[{ variants: ['nové'] }]]);
  expect(JSON.stringify(p)).toBe(before);
});

it.each(starts)('%s: bez workeru spočítá totéž v hlavním vlákně', (_, start) => {
  vi.stubGlobal('Worker', undefined);
  const results: unknown[] = [];
  start((v) => results.push(v));
  start((v) => results.push(v));
  expect(results).toHaveLength(2);
  expect(results[1]).toEqual(results[0]);
});
