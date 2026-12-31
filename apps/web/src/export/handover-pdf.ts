import {
  type Contract,
  type Project,
  contactOf,
  contractDefects,
  contractSummary,
  warrantyEnd,
} from '@ed/core';
import type { ReportBlock } from '@ed/io/report';
import type { TFunction } from 'i18next';
import { money } from '../editor/InvoiceBudget';
import { placeText, shortDay } from '../editor/siteText';
import { downloadBytes } from '../file';
import { loadFonts, safe } from './panel-drawing';

/** Role účastníka stavby, který dílo přebírá. Role je volný text. */
const CUSTOMER = /stavebník|stavebnice|investor|objednatel/i;
const BLANK = '........................................';

/** Předávací protokol: strany, cena se schválenými změnami, předané věci, vady a podpisy. */
export function handoverBlocks(p: Project, c: Contract, t: TFunction): ReportBlock[] {
  const contact = contactOf(p, c.supplier);
  const customer = p.site?.parties.filter((x) => CUSTOMER.test(x.role) && x.name) ?? [];
  const s = contractSummary(p, c, c.doneOn);
  const vat = t(`bid.vats.${c.vat}`);
  const until = warrantyEnd(c);
  const defects = contractDefects(p, c.id);
  const text = (parts: (string | false | undefined)[], glue = ', '): ReportBlock => ({
    kind: 'text',
    text: parts.filter(Boolean).join(glue),
  });
  const heading = (key: string): ReportBlock => ({ kind: 'heading', text: t(key) });
  const row = (key: string, value: string) => text([`${t(key)}: ${value || BLANK}`]);
  return [
    { kind: 'title', text: t('handover.report') },
    text([p.site?.name || p.name, p.site?.address]),
    heading('handover.parties'),
    row('handover.customer', customer.map((x) => x.name).join(', ')),
    row(
      'handover.supplier',
      [
        c.supplier,
        contact?.address,
        contact?.companyNo && `${t('contact.companyNo')} ${contact.companyNo}`,
        contact?.vatNo && `${t('contact.vatNo')} ${contact.vatNo}`,
      ]
        .filter(Boolean)
        .join(', '),
    ),
    heading('handover.work'),
    text([c.name]),
    ...(c.number ? [row('contract.number', c.number)] : []),
    ...(c.signedOn ? [row('contract.signedOn', shortDay(c.signedOn))] : []),
    ...(s.endOn ? [row('contract.dueOn', shortDay(s.endOn))] : []),
    row('contract.doneOn', c.doneOn && shortDay(c.doneOn)),
    heading('handover.price'),
    row('handover.agreed', `${money(c.cents)} ${vat}`),
    ...c.changes
      .filter((x) => x.state === 'approved' && x.cents)
      .map((x) => text([`${x.name}: ${x.cents > 0 ? '+' : ''}${money(x.cents)}`])),
    ...(s.changesCents ? [row('handover.total', `${money(s.totalCents)} ${vat}`)] : []),
    heading('handover.items'),
    text([c.handover || BLANK]),
    heading('handover.defects'),
    ...(defects.length
      ? defects.map((x, i) =>
          text(
            [
              `${i + 1}. ${x.name}`,
              placeText(p, x, t),
              x.due && `${t('defect.due')} ${shortDay(x.due)}`,
              x.fixedOn && t('defect.state.fixed'),
            ],
            ' · ',
          ),
        )
      : [text([t('handover.noDefects')])]),
    heading('bid.warranty'),
    text([
      until ? t('contract.warrantyUntil', { date: shortDay(until) }) : c.warranty || BLANK,
      !!until && c.warranty,
    ]),
    { kind: 'signatures', labels: [t('handover.signCustomer'), t('handover.signSupplier')] },
  ];
}

export async function handoverPdf(p: Project, c: Contract, t: TFunction) {
  const [{ reportPdf }, fonts] = await Promise.all([import('@ed/io/report'), loadFonts()]);
  const title = `${t('handover.report')} – ${c.name}`;
  const bytes = await reportPdf(handoverBlocks(p, c, t), fonts, {
    title,
    date: new Date(),
    missingPhoto: t('diary.photoMissing'),
    page: (n, of) => t('diary.page', { n, of }),
  });
  downloadBytes(bytes, `${safe(title)}.pdf`, 'application/pdf');
}
