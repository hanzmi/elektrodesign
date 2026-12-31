import type { ServiceQuantity } from '@ed/services';
import type { TFunction } from 'i18next';

/** Název řádku soupisu potrubí, tvarovky nebo zařízení. */
export function quantityName(
  q: Pick<ServiceQuantity, 'item' | 'medium' | 'kind' | 'sizes' | 'angle' | 'material'>,
  t: TFunction,
): string {
  if (q.item === 'unit')
    return [t(`services.kind.${q.kind}`), q.material].filter(Boolean).join(' · ');
  if (q.kind === 'conductor')
    return `${t(`services.medium.${q.medium}`)} · ${q.material ?? t('earthing.noMaterial')}`;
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

const mm = (n: number) => n.toLocaleString('cs-CZ', { useGrouping: false });
/** Řada trubek jako text: vnější/vnitřní průměr, u stejných jen jedno číslo. */
export const formatSizes = (sizes: readonly { outerMm: number; boreMm: number }[]) =>
  sizes
    .map((s) => (s.outerMm === s.boreMm ? mm(s.outerMm) : `${mm(s.outerMm)}/${mm(s.boreMm)}`))
    .join('; ');
/** „16/12; 20/15,4“ nebo „100; 125“; null = text nejde přečíst. */
export function parseSizes(text: string): { outerMm: number; boreMm: number }[] | null {
  const out: { outerMm: number; boreMm: number }[] = [];
  // čárka s mezerou odděluje rozměry, bez mezery je desetinná
  for (const part of text.split(/;|\n|,\s+/).map((x) => x.trim())) {
    if (!part) continue;
    const m = /^(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+(?:[.,]\d+)?))?$/.exec(part);
    if (!m) return null;
    const outerMm = Number(m[1]!.replace(',', '.'));
    const boreMm = m[2] ? Number(m[2].replace(',', '.')) : outerMm;
    if (!(boreMm > 0) || boreMm > outerMm) return null;
    out.push({ outerMm, boreMm });
  }
  return out.sort((a, b) => a.boreMm - b.boreMm);
}
