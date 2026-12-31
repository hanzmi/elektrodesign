import type { Id } from '@ed/core';
import type { FoundationStep } from '@ed/geometry';
import { create } from 'zustand';
import { type MainView, useProjectStore } from './store';

export const FOUNDATION_MODES = ['plan', 'section', 'table'] as const;
export type FoundationMode = (typeof FOUNDATION_MODES)[number];

interface FoundationNav {
  step: FoundationStep;
  mode: FoundationMode;
  stripId: Id | null;
  /** Stěna, jejíž část pasu je vybraná; vede jí řez. */
  wallId: Id | null;
  /** Stěny pro nový pas; null = nevybírá se. */
  picking: Id[] | null;
  /** Pole, které má panel ukázat (`data-testid`). */
  field: { id: string; n: number } | null;
  /** Kam se vrátit, když plochu otevřelo Elektro. */
  from: MainView | null;
}
export const useFoundationNav = create<FoundationNav>(() => ({
  step: 'strips',
  mode: 'plan',
  stripId: null,
  wallId: null,
  picking: null,
  field: null,
  from: null,
}));

/** Kroky, které nechávají zapnuté moduly. */
export const stepOn = (step: FoundationStep, disabled: readonly string[]) =>
  !disabled.includes(step === 'earthing' ? 'wiring' : 'plan');

/** Otevře pracovní plochu Základy; uzemnění otevřené z Elektra si pamatuje, kam se vrátit. */
export function openFoundation(step?: FoundationStep) {
  const s = useProjectStore.getState();
  const { step: last, from } = useFoundationNav.getState();
  const next = step ?? (last === 'earthing' ? 'strips' : last);
  useFoundationNav.setState({
    step: next,
    from: s.mainView === 'foundation' ? from : next === 'earthing' ? s.mainView : null,
  });
  s.setMainView('foundation');
}

/** Ukáže pole v panelu a předtím krok a pas, ke kterému patří. */
export function showFoundationField(
  id: string,
  at: Partial<Pick<FoundationNav, 'step' | 'stripId' | 'wallId'>> = {},
) {
  useFoundationNav.setState((s) => ({
    ...at,
    picking: null,
    field: { id, n: (s.field?.n ?? 0) + 1 },
  }));
}
