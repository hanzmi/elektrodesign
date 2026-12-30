import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
async function keep(storage: unknown) {
  vi.stubGlobal('navigator', { storage });
  const { keepStorage } = await import('./autosave');
  await keepStorage();
  await keepStorage();
}

it('o trvalé uložení požádá jednou a jen když ho stavba nemá', async () => {
  const persist = vi.fn(async () => false);
  await keep({ persisted: async () => false, persist });
  expect(persist).toHaveBeenCalledTimes(1);
  vi.resetModules();
  persist.mockClear();
  await keep({ persisted: async () => true, persist });
  expect(persist).not.toHaveBeenCalled();
});

it('prohlížeč bez podpory ukládání nezastaví', async () => {
  await expect(keep(undefined)).resolves.toBeUndefined();
});
