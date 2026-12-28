import { type Project, SITE_FIELDS, diaryHours, sitePhotos } from '@ed/core';
import type { ReportBlock } from '@ed/io/report';
import type { TFunction } from 'i18next';
import {
  consentText,
  entryRows,
  inspectionName,
  longDay,
  photoText,
  placeText,
} from '../editor/siteText';
import { downloadBytes } from '../file';
import { loadFonts, safe } from './panel-drawing';

/** Obsah deníku od nejstaršího zápisu: karta, zápisy s fotkami a kontroly. Koncepty vynechá. */
export function diaryBlocks(
  p: Project,
  assets: Readonly<Record<string, Uint8Array>>,
  t: TFunction,
): ReportBlock[] {
  const site = p.site;
  const entries = (p.diary ?? [])
    .filter((e) => !e.draft)
    .sort((a, b) => a.date.localeCompare(b.date));
  const photos = sitePhotos(p);
  const hours = diaryHours(entries);
  const text = (s: string): ReportBlock => ({ kind: 'text', text: s });
  const drafts = (p.diary?.length ?? 0) - entries.length;
  return [
    { kind: 'title', text: t('diary.title') },
    text(site?.name || p.name),
    { kind: 'small', text: t('diary.notLegal') },
    ...(site
      ? [
          ...SITE_FIELDS.filter((f) => f !== 'name' && site[f]).map((f) =>
            text(`${t(`site.field.${f}`)}: ${site[f]}`),
          ),
          ...site.parties.map((x) =>
            text([x.role, x.name, x.duty, x.licence, x.contact].filter(Boolean).join(' · ')),
          ),
          ...site.docs.map((d) => text([d.name, d.where].filter(Boolean).join(': '))),
        ]
      : []),
    text(
      t('diary.sum', {
        own: hours.own.toLocaleString('cs-CZ'),
        paid: hours.paid.toLocaleString('cs-CZ'),
      }),
    ),
    ...(drafts ? [{ kind: 'small' as const, text: t('diary.draftsOut', { n: drafts }) }] : []),
    ...entries.flatMap((e): ReportBlock[] => {
      const own = photos.filter((x) => x.entry.id === e.id);
      return [
        { kind: 'heading', text: longDay(e.date) },
        {
          kind: 'small',
          text: [e.author, e.crew, e.weather, e.siteState].filter(Boolean).join(' · ') || '—',
        },
        ...(e.work ? [text(e.work)] : []),
        ...entryRows(e, p, t).map(([name, value]) => text(`${name}: ${value}`)),
        ...(p.invoices ?? [])
          .filter((i) => e.invoiceIds.includes(i.id))
          .map((i) => text(`${t('diary.bill')}: ${i.supplier}, ${i.number}`)),
        ...(own.length
          ? [
              {
                kind: 'photos' as const,
                photos: own.map((x) => ({
                  jpeg: assets[x.key] ?? null,
                  caption: photoText(p, x, t),
                })),
              },
            ]
          : []),
      ];
    }),
    ...(p.inspections ?? [])
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .flatMap((i): ReportBlock[] => [
        { kind: 'heading', text: `${t('inspection.one')}: ${inspectionName(i, t)}` },
        {
          kind: 'small',
          text: [longDay(i.date), placeText(p, i, t), i.responsible].filter(Boolean).join(' · '),
        },
        text(`${t(`inspection.results.${i.result}`)}. ${consentText(i, t)}`),
        ...(i.note ? [text(i.note)] : []),
        ...i.defects.map((d) =>
          text(
            `${t('inspection.defect')}: ${d.text}${d.responsible && ` (${d.responsible})`}, ${
              d.fixedOn ? t('inspection.fixed', { date: longDay(d.fixedOn) }) : t('inspection.open')
            }`,
          ),
        ),
      ]),
  ];
}

export async function diaryPdf(
  p: Project,
  assets: Readonly<Record<string, Uint8Array>>,
  t: TFunction,
) {
  const [{ reportPdf }, fonts] = await Promise.all([import('@ed/io/report'), loadFonts()]);
  const title = `${t('diary.title')} – ${p.site?.name || p.name}`;
  const bytes = await reportPdf(diaryBlocks(p, assets, t), fonts, {
    title,
    date: new Date(),
    missingPhoto: t('diary.photoMissing'),
    page: (n, of) => t('diary.page', { n, of }),
  });
  downloadBytes(bytes, `${safe(title)}.pdf`, 'application/pdf');
}
