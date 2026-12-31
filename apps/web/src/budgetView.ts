import type { Id, Project } from '@ed/core';
import { entityBom, filterBom, type ProjectBom } from '@ed/electrical';
import { writeXlsx } from '@ed/io';
import type { TFunction } from 'i18next';
import {
  bomRow,
  budgetSheet,
  costSheet,
  pricingSheet,
  roomComparison,
  roomLabels,
  roomSheet,
  vatNote,
} from './bomView';
import { downloadBytes, projectFileName, XLSX_MIME } from './file';

export const BUDGET_TABS = [
  'summary',
  'materials',
  'labor',
  'costing',
  'offers',
  'procurement',
  'invoices',
] as const;
export type BudgetTab = (typeof BUDGET_TABS)[number];

export const formatCzk = (cents: number) =>
  (cents / 100).toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' });

/** Zdrojem je kabel nebo drážka: ve výkresu se ukáže prvek, u kterého začíná. */
export const alongCable = (key: string) =>
  key.startsWith('cable:') || key === 'work:vertical' || key === 'work:horizontal';

/**
 * Část rozpočtu ve zvoleném rozsahu: řádky, součty a poznámky. Stejná data má obrazovka, tisk
 * i XLSX, ať se stahuje z Rozpočtu, nebo z Domů.
 */
export function budgetView(
  project: Project,
  bom: ProjectBom,
  at: { tab: BudgetTab; scope: string; entityId?: Id | undefined },
  t: TFunction,
) {
  const { tab, scope, entityId } = at;
  const lines =
    scope === 'all'
      ? bom.lines
      : scope === 'entity'
        ? entityId
          ? entityBom(project, bom.lines, entityId)
          : []
        : filterBom(bom.lines, (s) => (s.roomId ?? 'none') === scope);
  const all = lines.map((line) => bomRow(project, line, t));
  const labor = all.filter((r) => r.spec.group === 'work');
  const materials = all.filter((r) => r.spec.group !== 'work');
  const visible = (
    [
      { key: 'materials', items: materials },
      { key: 'labor', items: labor },
    ] as const
  ).filter((g) => g.items.length && ((tab !== 'materials' && tab !== 'labor') || tab === g.key));
  const rows = visible.flatMap((g) => g.items);
  const subtotal = (items: typeof rows) => items.reduce((sum, r) => sum + (r.cents ?? 0), 0);
  const chases = labor.filter((r) => alongCable(r.key));
  const hasMasonry = materials.some(
    (r) =>
      r.trade === 'construction' &&
      r.spec.group !== 'finish' &&
      r.spec.group !== 'drywall' &&
      r.spec.group !== 'foundation' &&
      r.spec.group !== 'roof' &&
      r.spec.group !== 'stairs',
  );
  const unfinished = new Set(
    bom.finishIssues.flatMap((i) => (scope === 'all' || scope === i.roomId ? [i.roomId] : [])),
  ).size;
  const includeWork = tab !== 'materials' && labor.length > 0;
  const unpriced = rows.filter((r) => r.price === null).length;
  const unmeasured = rows.reduce((s, r) => s + r.missing, 0);
  const shownLines = lines.filter(
    (l) => tab === 'summary' || (l.spec.group === 'work') === (tab === 'labor'),
  );
  const issues = (code: (typeof bom.issues)[number]['code']) =>
    scope === 'all' ? bom.issues.filter((i) => i.code === code) : [];
  const incomplete = unpriced > 0 || unmeasured > 0 || issues('invalid').length > 0;
  const issueNotes = (['noPlan', 'invalid', 'check'] as const).flatMap((code) => {
    const list = issues(code);
    if (!list.length || tab === 'labor') return [];
    const text = [...new Set(list.flatMap((i) => i.message ?? []))].join(' ');
    return [
      t(`budget.${code === 'noPlan' ? code : code + 'Plan'}`, { n: list.length }) +
        (text && ' · ' + text),
    ];
  });
  if (unfinished) issueNotes.push(t('finish.budgetIssue', { n: unfinished }));
  return {
    tab,
    lines,
    shownLines,
    all,
    labor,
    materials,
    visible,
    rows,
    subtotal,
    total: subtotal(rows),
    chases,
    hasMasonry,
    includeWork,
    unpriced,
    unmeasured,
    incomplete,
    issueNotes,
    title: t('budget.' + tab),
    label:
      roomLabels(project, t).get(scope as Id) ??
      t(scope === 'all' ? 'budget.all' : scope === 'entity' ? 'budget.entityScope' : 'budget.none'),
    comparison: scope === 'all' && rows.length ? roomComparison(project, shownLines, t) : null,
    caption: t(
      incomplete
        ? 'budget.partial'
        : tab === 'labor'
          ? 'budget.workTotal'
          : includeWork
            ? 'budget.withWork'
            : 'budget.total',
    ),
    workSummary: t('budget.workSummary', {
      amount: formatCzk(labor.reduce((v, r) => v + (r.cents ?? 0), 0)),
      missing: labor.filter((r) => r.price === null).length,
    }),
  };
}
export type BudgetView = ReturnType<typeof budgetView>;

/** Stáhne sešit XLSX zobrazené části; vždy celý rozsah, filtr obrazovky ho nezmenší. */
export function downloadBudget(project: Project, v: BudgetView, t: TFunction) {
  const bytes = writeXlsx(
    v.tab === 'costing'
      ? [costSheet(project, v.lines, t)]
      : [
          budgetSheet(v.title, v.rows, t, [
            [v.caption, null, null, null, null, v.total / 100],
            [project.name + ' · ' + v.label],
            [vatNote(project, t)],
            [t('budget.missing', { n: v.unpriced, m: v.unmeasured })],
            ...v.issueNotes.map((note) => [note]),
            ...(v.includeWork ? [[v.workSummary], [t('budget.jobsNote')]] : []),
            ...(v.includeWork && v.chases.length ? [[t('budget.chaseNote')]] : []),
            ...(v.hasMasonry && v.tab !== 'labor' ? [[t('budget.masonryNote')]] : []),
            [t('budget.note')],
            [t('bom.note')],
          ]),
          ...(v.comparison ? [roomSheet(project, v.shownLines, t)] : []),
        ],
  );
  downloadBytes(
    bytes,
    projectFileName('rozpocet-' + v.title + '-' + v.label).replace(/\.edc$/, '.xlsx'),
    XLSX_MIME,
  );
}

/** Stáhne podklad k ocenění celé stavby, který jde po vyplnění načíst jako ceník. */
export function downloadPricing(project: Project, bom: ProjectBom, t: TFunction) {
  downloadBytes(
    writeXlsx([pricingSheet(project, bom.lines, t)]),
    projectFileName('podklad-k-oceneni-' + project.name).replace(/\.edc$/, '.xlsx'),
    XLSX_MIME,
  );
}
