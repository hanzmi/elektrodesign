import type { DiaryEntry, Inspection, Project, SitePhoto } from '@ed/core';
import type { TFunction } from 'i18next';

const amount = (qty: number | null, unit: string) =>
  qty === null ? '' : `, ${qty.toLocaleString('cs-CZ')} ${unit}`.trimEnd();
export const shortDay = (date: string) => new Date(date + 'T12:00').toLocaleDateString('cs-CZ');
export const longDay = (date: string) =>
  new Date(date + 'T12:00').toLocaleDateString('cs-CZ', { dateStyle: 'full' });

/** Podrobnosti zápisu jako dvojice název a hodnota; stejné na obrazovce i v PDF. */
export function entryRows(e: DiaryEntry, p: Project, t: TFunction): [string, string][] {
  const stage = p.siteStages?.find((s) => s.id === e.stageId);
  return [
    ...(stage ? [[t('stage.one'), stage.name] as [string, string]] : []),
    ...(e.people ?? []).map((x): [string, string] => [
      t(`diary.kinds.${x.kind}`),
      [`${x.name} ${x.surname}`.trim(), x.firm, x.from && x.to && `${x.from}–${x.to}`]
        .filter(Boolean)
        .join(', ') + `, ${x.hours.toLocaleString('cs-CZ')} h`,
    ]),
    ...(e.jobs ?? []).map((j): [string, string] => [
      t('diary.job'),
      j.text +
        amount(j.qty, j.unit) +
        (j.roomId ? `, ${p.rooms[j.roomId]?.name ?? t('diary.roomGone')}` : '') +
        (j.progress && ` (${j.progress})`),
    ]),
    ...(e.goods ?? []).map((g): [string, string] => [
      t(`diary.goodsKind.${g.kind}`),
      g.name + amount(g.qty, g.unit) + (g.note && ` (${g.note})`),
    ]),
    ...(e.noGoods ? [[t('diary.goods'), t('diary.none')] as [string, string]] : []),
    ...(e.noMachinery ? [[t('diary.machinery'), t('diary.none')] as [string, string]] : []),
    ...(['machinery', 'dust', 'access'] as const).flatMap((k): [string, string][] =>
      e[k] ? [[t(`diary.${k}`), e[k]]] : [],
    ),
    ...(e.events ?? []).map((x): [string, string] => [t(`diary.event.${x.kind}`), x.text]),
  ];
}

/** Podlaží, místnost a že jde o stěnu; smazané místo se pojmenuje. */
export function placeText(
  p: Project,
  x: { [K in 'floorId' | 'roomId' | 'wallId']?: DiaryEntry['id'] | null | undefined },
  t: TFunction,
): string {
  const gone = t('site.gone');
  return [
    x.floorId && (p.floors[x.floorId]?.name ?? gone),
    x.roomId && (p.rooms[x.roomId]?.name ?? gone),
    x.wallId && (p.walls[x.wallId] ? t('site.wall') : `${t('site.wall')} (${gone})`),
  ]
    .filter(Boolean)
    .join(' · ');
}
export const photoText = (p: Project, x: SitePhoto, t: TFunction) =>
  [
    new Date(x.date + 'T12:00').toLocaleDateString('cs-CZ'),
    x.phase && t(`photo.phases.${x.phase}`),
    x.trade && t(`photo.trades.${x.trade}`),
    placeText(p, x, t),
    x.dims,
    x.drawing && `${t('photo.drawing')}: ${x.drawing}`,
    x.note,
  ]
    .filter(Boolean)
    .join(' · ');
export const inspectionName = (i: Pick<Inspection, 'kind' | 'name'>, t: TFunction) =>
  t(`inspection.kinds.${i.kind}`) + (i.name && ` · ${i.name}`);
export const consentText = (i: Inspection, t: TFunction) =>
  i.consent
    ? t('inspection.consented', {
        by: i.consent.by,
        at: new Date(i.consent.at).toLocaleString('cs-CZ'),
      })
    : t('inspection.noConsent');
