import type { DefectRow, Project } from '@ed/core';
import type { ReportBlock } from '@ed/io/report';
import type { TFunction } from 'i18next';
import { placeText, shortDay } from '../editor/siteText';
import { downloadBytes } from '../file';
import { loadFonts, safe } from './panel-drawing';

/** Soupis vad k předání: co, kde, kdo, do kdy a fotky, v pořadí ze seznamu. */
export function defectBlocks(
  p: Project,
  rows: readonly DefectRow[],
  assets: Readonly<Record<string, Uint8Array>>,
  t: TFunction,
): ReportBlock[] {
  return rows.flatMap((r, i): ReportBlock[] => [
    { kind: 'heading', text: `${i + 1}. ${r.name}` },
    {
      kind: 'text',
      text: [
        placeText(p, r.place, t),
        r.responsible && `${t('defect.responsible')}: ${r.responsible}`,
        `${t('defect.foundOn')} ${shortDay(r.foundOn)}`,
        r.due && `${t('defect.due')} ${shortDay(r.due)}`,
        r.defect?.claimedOn && `${t('defect.claimedOn')} ${shortDay(r.defect.claimedOn)}`,
        t(`defect.state.${r.state}`),
      ]
        .filter(Boolean)
        .join(' · '),
    },
    ...(r.defect?.note ? [{ kind: 'text' as const, text: r.defect.note }] : []),
    ...(r.defect?.photos.length
      ? [
          {
            kind: 'photos' as const,
            photos: r.defect.photos.map((key) => ({ jpeg: assets[key] ?? null, caption: '' })),
          },
        ]
      : []),
  ]);
}

export async function defectsPdf(
  p: Project,
  rows: readonly DefectRow[],
  assets: Readonly<Record<string, Uint8Array>>,
  t: TFunction,
) {
  const [{ reportPdf }, fonts] = await Promise.all([import('@ed/io/report'), loadFonts()]);
  const name = p.site?.name || p.name;
  const title = `${t('defect.report')} – ${name}`;
  const blocks: ReportBlock[] = [
    { kind: 'title', text: t('defect.report') },
    { kind: 'text', text: [name, p.site?.address].filter(Boolean).join(', ') },
    ...defectBlocks(p, rows, assets, t),
  ];
  const bytes = await reportPdf(blocks, fonts, {
    title,
    date: new Date(),
    missingPhoto: t('diary.photoMissing'),
    page: (n, of) => t('diary.page', { n, of }),
  });
  downloadBytes(bytes, `${safe(title)}.pdf`, 'application/pdf');
}
