import type { Id } from './ids';

/** Původ entity nebo vazby: vytvořená automatikou, nebo ručně uživatelem. */
export type Origin = 'auto' | 'manual';

/** Společný základ všech entit modelu (SPEC: Závazné principy modelu). */
export interface EntityBase {
  readonly id: Id;
  origin: Origin;
  locked: boolean;
}

export function isEntity(value: unknown): value is EntityBase {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'origin' in value &&
    'locked' in value
  );
}

/**
 * Automatika smí měnit jen entity s origin=auto, které nejsou zamčené.
 * (CLAUDE.md: Automatika nikdy nepřepíše entity s origin=manual nebo locked=true.)
 */
export function canAutomationModify(entity: Pick<EntityBase, 'origin' | 'locked'>): boolean {
  return entity.origin === 'auto' && !entity.locked;
}
