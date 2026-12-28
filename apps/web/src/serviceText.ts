import type { ServiceQuantity } from '@ed/services';
import type { TFunction } from 'i18next';

/** Název řádku soupisu potrubí, tvarovky nebo zařízení. */
export function quantityName(
  q: Pick<ServiceQuantity, 'item' | 'medium' | 'kind' | 'sizes' | 'angle'>,
  t: TFunction,
): string {
  if (q.item === 'unit') return t(`services.kind.${q.kind}`);
  const sizes = q.sizes.map((s) => s?.toLocaleString('cs-CZ') ?? '?').join('/');
  return [
    t(q.item === 'pipe' ? `services.${q.kind}` : `services.fitting.${q.kind}`),
    q.angle !== null && `${q.angle}°`,
    `⌀ ${sizes}`,
    q.medium && t(`services.medium.${q.medium}`),
  ]
    .filter(Boolean)
    .join(' · ');
}
