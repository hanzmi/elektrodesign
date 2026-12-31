import type { SizingGap } from '@ed/electrical';
import type { TFunction } from 'i18next';

const SHOWN = 3;

/** Co chybí k posouzení kabelu; u předřazených úseků i to, u kterých kabelů. */
export function sizingGaps(
  t: TFunction,
  missing: readonly SizingGap[],
  upstream: readonly string[] = [],
): string {
  const cables = upstream.slice(0, SHOWN).join(', ') + (upstream.length > SHOWN ? ', …' : '');
  return missing
    .map((g) => t(`sizing.gap.${g}`) + (g === 'upstream' ? ` (${cables})` : ''))
    .join(', ');
}
