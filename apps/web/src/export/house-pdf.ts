import { type Project, careRows, contactOf, meterUse, warrantyEnd } from '@ed/core';
import type { ReportBlock } from '@ed/io/report';
import type { TFunction } from 'i18next';
import { placeText, shortDay } from '../editor/siteText';
import { downloadBytes } from '../file';
import { loadFonts, safe } from './panel-drawing';

const number = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 1 });

/** Kniha domu: kdo co postavil a dokud ručí, údržba s historií a spotřeba podle měřičů. */
export function houseBlocks(p: Project, today: string, t: TFunction): ReportBlock[] {
  const text = (parts: (string | false | null | undefined)[]): ReportBlock => ({
    kind: 'text',
    text: parts.filter(Boolean).join(' · '),
  });
  const heading = (key: string): ReportBlock => ({ kind: 'heading', text: t(key) });
  const works = (p.contracts ?? []).filter((c) => c.doneOn);
  const care = careRows(p, today);
  return [
    { kind: 'title', text: t('care.report') },
    text([p.site?.name || p.name, p.site?.address, shortDay(today)]),
    heading('care.works'),
    ...(works.length
      ? works.map((c) => {
          const contact = contactOf(p, c.supplier);
          const until = warrantyEnd(c);
          return text([
            c.name,
            c.supplier,
            contact?.phone,
            contact?.email,
            `${t('contract.doneOn')} ${shortDay(c.doneOn)}`,
            until && t('contract.warrantyUntil', { date: shortDay(until) }),
          ]);
        })
      : [text([t('care.noWorks')])]),
    heading('care.title'),
    ...(care.length
      ? care.flatMap(({ care: c, next }) => [
          text([
            c.name,
            placeText(p, c, t),
            c.responsible,
            contactOf(p, c.responsible)?.phone,
            !!c.everyMonths && t('care.every', { count: c.everyMonths }),
            next && `${t('care.next')} ${shortDay(next)}`,
          ]),
          ...(c.note ? [text([c.note])] : []),
          ...[...c.log]
            .sort((a, b) => b.date.localeCompare(a.date))
            .map((x) => text([`– ${shortDay(x.date)}`, x.who, x.note])),
        ])
      : [text([t('care.none')])]),
    heading('care.parts.meters'),
    ...(p.meters?.length
      ? p.meters.flatMap((m) => {
          const last = m.readings.at(-1);
          return [
            text([
              m.name,
              m.number && `${t('meter.number')} ${m.number}`,
              last && `${t('meter.state')} ${number(last.value)} ${m.unit}, ${shortDay(last.date)}`,
            ]),
            ...meterUse(m).years.map((y) =>
              text([`– ${y.year}`, `${number(y.used)} ${m.unit}`, `${t('meter.days')}: ${y.days}`]),
            ),
          ];
        })
      : [text([t('meter.none')])]),
  ];
}

export async function housePdf(p: Project, today: string, t: TFunction) {
  const [{ reportPdf }, fonts] = await Promise.all([import('@ed/io/report'), loadFonts()]);
  const title = `${t('care.report')} – ${p.site?.name || p.name}`;
  const bytes = await reportPdf(houseBlocks(p, today, t), fonts, {
    title,
    date: new Date(),
    missingPhoto: t('diary.photoMissing'),
    page: (n, of) => t('diary.page', { n, of }),
  });
  downloadBytes(bytes, `${safe(title)}.pdf`, 'application/pdf');
}
