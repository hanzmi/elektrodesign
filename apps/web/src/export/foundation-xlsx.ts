import type { Project } from '@ed/core';
import {
  type BomLineSource,
  clampFacts,
  earthLeads,
  earthMaterials,
  earthingCut,
  foundationMarks,
  foundationReport,
  foundationRevision,
  netOf,
  rebarPlaces,
  ruleFacts,
  ruleSource,
} from '@ed/electrical';
import {
  type PourPart,
  blockFill,
  blockLayout,
  foundationMeshes,
  foundationOrders,
  foundationRebar,
  foundationTakeoff,
  pipeAssemblies,
  pipeMountSteps,
  pipeBill,
  supplyOf,
} from '@ed/geometry';
import { type XlsxSheet, writeXlsx } from '@ed/io';
import { earthRuleGaps, earthingNetwork, protectionNames } from '@ed/services';
import type { TFunction } from 'i18next';
import { bomRow } from '../bomView';
import { factText, partName, reportKind } from '../foundationText';

export interface FoundationExport {
  /** Číslo etapy, 'none' = části bez etapy, null = vše. */
  stage: number | 'none' | null;
  prices: boolean;
}
export const inStage = (stage: FoundationExport['stage'], own: number | null | undefined) =>
  stage === null || (own ?? 'none') === stage;
export const stageText = (stage: FoundationExport['stage'], t: TFunction) =>
  stage === null
    ? t('foundation.report.all')
    : stage === 'none'
      ? t('foundation.blocks.pour.noStage')
      : t('foundation.orders.stage', { n: stage });

const m = (mm: number) => Math.round(mm) / 1000;
const round = (v: number, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;
type Row = XlsxSheet['rows'][number];

/** Nákupní sešit základů: souhrn, zdroje množství, řezy, spoje a betonáže. Prázdné listy chybí. */
export function foundationSheets(
  p: Project,
  { stage, prices }: FoundationExport,
  t: TFunction,
  now = new Date(),
): XlsxSheet[] {
  const f = p.foundation;
  const marks = foundationMarks(p);
  const keep = (s: BomLineSource) => inStage(stage, s.part?.stage);
  const report = foundationReport(p);
  const rows = report.rows.filter(({ line }) => line.sources.some((s) => keep(s) && s.qty > 0));
  const x = (key: string, values = {}) => t(`foundation.sheet.${key}`, values);
  const names = new Map(rows.map((r) => [r, bomRow(p, r.line, t)]));
  const gapText = (r: (typeof rows)[number]) =>
    r.gaps.filter((g) => g !== 'price').map((g) => t(`foundation.report.gap.${g}`));
  const open = rows.filter((r) => gapText(r).length);
  const unpriced = rows.filter((r) => r.cost.price === null).length;
  const stageOf = (n: number | null) => n ?? t('foundation.blocks.pour.noStage');
  const sheets: XlsxSheet[] = [];
  const add = (name: string, head: string[], body: Row[], columnWidths: number[]) => {
    if (body.length)
      sheets.push({
        name: x(`name.${name}`),
        rows: [head.map((k) => x(`col.${k}`)), ...body],
        columnWidths,
      });
  };

  sheets.push({
    name: x('name.summary'),
    columnWidths: [38, 90],
    rows: [
      [x('title'), open.length || !rows.length ? x('draft') : x('complete')],
      [x('project'), p.name],
      [x('date'), now.toLocaleDateString('cs-CZ')],
      [x('revision'), foundationRevision(p)],
      [x('stage'), stageText(stage, t)],
      ...(stage === null ? [] : [[null, t('foundation.report.stageHint')]]),
      ...(prices && unpriced ? [[x('noPrices'), unpriced]] : []),
      ...(rows.length ? [] : [[null, t('foundation.nothing')]]),
      [],
      ...(open.length ? [[x('missing'), null]] : []),
      ...open.map((r) => [names.get(r)!.name, gapText(r).join(' ')]),
      [],
      [t('bom.note')],
    ],
  });
  const material = rows.filter((r) => !r.cost.work);
  add(
    'purchase',
    ['item', 'kind', 'net', 'unit', 'buy', 'unit', 'how', 'detail', 'gaps'],
    material.map((r) => {
      const { name, unit } = names.get(r)!;
      const { cost, line } = r;
      return [
        name,
        t(`foundation.report.kind.${reportKind(r)}`),
        stage === null ? line.qty : netOf(line, keep),
        unit,
        round(cost.buyQty),
        unit,
        t(`foundation.report.from.${cost.buyFrom ?? 'none'}`, { pct: cost.wastePct ?? 0 }),
        r.facts.map((v) => factText(v, t)).join('; '),
        gapText(r).join(' '),
      ];
    }),
    [44, 16, 14, 8, 14, 8, 50, 60, 50],
  );
  if (prices)
    add(
      'prices',
      ['item', 'buy', 'unit', 'price', 'cost', 'supplier', 'date'],
      rows.map((r) => {
        const { name, unit, info } = names.get(r)!;
        const { cost } = r;
        return [
          name,
          round(cost.work ? cost.qty : cost.buyQty),
          unit,
          cost.price,
          cost.costCents === null ? null : cost.costCents / 100,
          info?.source || null,
          info?.date || null,
        ];
      }),
      [44, 14, 8, 16, 16, 24, 14],
    );
  add(
    'sources',
    ['item', 'part', 'stage', 'amount', 'unit'],
    rows.flatMap((r) => {
      const parts = new Map<string, { label: string; stage: number | null; qty: number }>();
      for (const s of r.line.sources) {
        if (!s.qty || !keep(s)) continue;
        const own = s.part?.stage ?? null;
        const label = s.part
          ? partName(p, { ...s, part: { ...s.part, stage: null } }, marks, t)
          : (s.label ?? '');
        const key = `${own}/${label}`;
        const old = parts.get(key);
        parts.set(key, { label, stage: own, qty: (old?.qty ?? 0) + s.qty });
      }
      const { name, unit } = names.get(r)!;
      return [...parts.values()].map((v) => [name, v.label, stageOf(v.stage), round(v.qty), unit]);
    }),
    [44, 44, 14, 14, 8],
  );

  const { free, orders } = foundationOrders(p);
  const pourName = (v: PourPart) =>
    v.stripId
      ? `${marks.strip(v.stripId)} ${v.name}`
      : t(v.kind === 'slab' ? 'foundation.orders.slab' : 'foundation.orders.blocks');
  add(
    'pours',
    ['order', 'date', 'part', 'stage', 'mix', 'net', 'unit', 'buy', 'unit', 'gaps'],
    [
      ...orders.flatMap((o) =>
        o.parts
          .filter((v) => inStage(stage, v.stage))
          .map((v, i): Row => {
            const first = i === 0;
            return [
              o.order.name,
              o.order.date || null,
              pourName(v),
              stageOf(v.stage),
              v.concrete || null,
              v.volumeM3 === null ? null : round(v.volumeM3),
              'm³',
              // objednávka má jedno množství pro všechny své části
              first ? round(o.orderM3) : null,
              first ? 'm³' : null,
              first ? o.issues.map((c) => t(`foundation.orders.issue.${c}`)).join(' ') : null,
            ];
          }),
      ),
      ...free
        .filter((v) => inStage(stage, v.stage))
        .map((v): Row => [
          x('noOrder'),
          null,
          pourName(v),
          stageOf(v.stage),
          v.concrete || null,
          v.volumeM3 === null ? null : round(v.volumeM3),
          'm³',
          null,
          null,
          null,
        ]),
    ],
    [26, 12, 34, 14, 14, 12, 6, 12, 6, 50],
  );
  const layers = stage === null || stage === 'none' ? foundationTakeoff(p).layers : [];
  add(
    'layers',
    ['item', 'thickness', 'net', 'unit', 'tons', 'trips', 'bottom', 'top'],
    layers.map((l, i) => {
      const supply = f?.layers[i]?.supply;
      const s = supply ? supplyOf(l.volumeM3, supply) : null;
      return [
        l.name,
        l.thicknessMm,
        round(l.volumeM3),
        'm³',
        s?.orderT == null ? null : round(s.orderT),
        s?.trips?.count ?? null,
        round(l.z0, 1),
        round(l.z1, 1),
      ];
    }),
    [34, 14, 12, 6, 14, 10, 18, 18],
  );

  const typeName = (id: string) => f?.blockTypes.find((v) => v.id === id)?.name ?? '';
  const pieceName = (v: { kind: string; code: string }) =>
    [t(`foundation.blocks.kind.${v.kind}`), v.code].filter(Boolean).join(' ');
  const layout = blockLayout(p);
  if (stage === null)
    add(
      'blocks',
      [
        ...['item', 'piece', 'length', 'full', 'cutPieces', 'used'],
        ...['stock', 'buyPieces', 'pallets', 'loose'],
      ],
      blockFill(p).purchase.map((v) => [
        ...[typeName(v.typeId), pieceName(v), round(v.lengthMm, 1), v.full, v.cuts, v.bought],
        ...[v.stock, v.buy, v.loose?.pallets ?? null, v.loose?.pieces ?? null],
      ]),
      [30, 22, 14, 14, 12, 14, 12, 12, 14, 14],
    );
  const laid = new Map(layout.pieces.map((v) => [v.id, v]));
  const mm = (v: number) => round(v, 1).toLocaleString('cs-CZ');
  add(
    'blockCuts',
    ['no', 'item', 'stage', 'pieces', 'left'],
    layout.sources
      .filter((s) => inStage(stage, s.stage))
      .map((s) => [
        s.n,
        typeName(s.typeId),
        stageOf(s.stage),
        s.pieces
          .map((id) => `${marks.block(laid.get(id)!)} (${mm(laid.get(id)!.lengthMm)} mm)`)
          .join(', '),
        round(s.leftMm, 1),
      ]),
    [10, 30, 14, 60, 14],
  );

  const bars = foundationRebar(p);
  const places = rebarPlaces(p, marks);
  add(
    'bars',
    [
      ...['mark', 'item', 'steel', 'shape', 'where', 'stage'],
      ...['count', 'length', 'metres', 'laps', 'weight', 'cover', 'note'],
    ],
    bars.items
      .filter((v) => inStage(stage, v.group.stage))
      .flatMap((v) =>
        v.pieces.map((c, i): Row => [
          v.group.mark,
          v.group.name || null,
          `${v.type.name} ⌀${v.type.diameterMm}`,
          [
            t(`foundation.rebar.shapes.${v.group.shape?.kind ?? 'straight'}`),
            v.group.shape?.legsMm.map(mm).join(' + '),
          ]
            .filter(Boolean)
            .join(' '),
          places.get(v.group.id)!.join(', '),
          stageOf(v.group.stage),
          c.count,
          round(c.mm, 1),
          round((c.count * c.mm) / 1000),
          i ? null : v.laps,
          v.type.kgPerM === null ? null : round((c.count * c.mm * v.type.kgPerM) / 1000),
          v.group.coverMm,
          v.group.note || null,
        ]),
      ),
    [10, 24, 18, 26, 18, 14, 10, 16, 12, 10, 14, 12, 30],
  );
  add(
    'barCuts',
    ['no', 'steel', 'stage', 'from', 'barLength', 'pieces', 'left'],
    bars.cuts
      .filter((c) => inStage(stage, c.stage))
      .flatMap((c) =>
        c.plan.bins
          .filter((b) => b.pieces.length)
          .map((b, i): Row => [
            i + 1,
            `${c.type.name} ⌀${c.type.diameterMm}`,
            stageOf(c.stage),
            x(b.stock === 'offcut' ? 'fromStock' : 'fromNew'),
            round(b.mm, 1),
            grouped(b.pieces.map((v) => `${v.id}: ${mm(v.mm)} mm`)).join(', '),
            round(b.leftMm, 1),
          ]),
      ),
    [10, 18, 14, 16, 16, 70, 14],
  );

  for (const l of foundationMeshes(p)) {
    if (!l.sheet || !l.layer.pieces.length || !inStage(stage, null)) continue;
    const { sheet } = l;
    const own = l.layer.pieces;
    const mark = marks.mesh(l.layer.id);
    const no = (v: (typeof own)[number]) => `${mark}-${own.indexOf(v) + 1}`;
    const tiles = [...new Map(own.map((v) => [v.sheet, v.stock]))].sort((a, b) => a[0] - b[0]);
    sheets.push({
      name: `${x('name.mesh')} ${mark}`,
      columnWidths: [16, 16, 18, 18, 60, 16],
      rows: [
        ['tile', 'from', 'length', 'width', 'pieces', 'leftArea'].map((k) => x(`col.${k}`)),
        ...tiles.map(([n, stock]): Row => {
          const size = stock === null ? sheet : (sheet.stock[stock] ?? sheet);
          const cut = own.filter((v) => v.sheet === n);
          const area = cut.reduce((s, v) => s + v.l * v.w, 0);
          return [
            `${mark}-T${n}`,
            x(stock === null ? 'fromNew' : 'fromStock'),
            size.lengthMm,
            size.widthMm,
            cut.map((v) => `${no(v)} (${mm(v.l)} × ${mm(v.w)} mm)`).join(', '),
            round((size.lengthMm * size.widthMm - area) / 1e6),
          ];
        }),
        [],
        [l.layer.name || null, sheet.name],
        ...(l.done ? [] : [[x('draft'), t('foundation.report.gap.meshPlan')]]),
      ],
    });
  }

  if (inStage(stage, null)) {
    const assemblies = pipeAssemblies(p);
    const runs = new Map(assemblies.map((a) => [a.run.id, a]));
    const steps = pipeMountSteps(assemblies);
    const bill = pipeBill(p);
    add(
      'pipeOrder',
      [
        'item',
        'maker',
        'code',
        'needPcs',
        'packSize',
        'packCount',
        'orderPcs',
        'extraPcs',
        'pieces',
      ],
      [
        ...bill.rows.map(({ product, count, packs, orderedCount, surplusCount, parts }) => [
          product.name,
          product.maker,
          product.code,
          count,
          packs?.size ?? null,
          packs?.count ?? null,
          orderedCount,
          surplusCount,
          parts.map((v) => v.mark).join(', '),
        ]),
        ...bill.seals.map((s) => [
          t('foundation.assembly.seal', { name: s.name }),
          null,
          null,
          s.count,
          null,
          null,
          s.count,
          0,
          s.parts.map((v) => v.mark).join(', '),
        ]),
      ],
      [34, 20, 20, 16, 16, 16, 18, 16, 48],
    );
    const pipeMm = (v: number | null) => (v === null ? null : round(v, 2));
    const issues = new Map<string, string[]>();
    const note = (id: string, message: string) =>
      issues.set(id, [...(issues.get(id) ?? []), message]);
    for (const a of assemblies)
      for (const issue of a.issues)
        if (issue.partId)
          note(
            issue.partId,
            t(`pipework.issue.${issue.code}`, {
              value: issue.value ?? '—',
              limit: issue.limit ?? '—',
            }),
          );
    for (const issue of bill.issues) note(issue.partId, t(`pipework.bill.issue.${issue.code}`));
    add(
      'pipeMount',
      [
        'pipeRun',
        'direction',
        'no',
        'mark',
        'item',
        'code',
        'parentMark',
        'parentEnd',
        'ownEnd',
        'insertMm',
        'length',
        'trim',
        'slope',
        'origin',
        'note',
        'pipeChecks',
      ],
      steps.map(({ piece: v, installation: k }) => {
        const a = runs.get(k.runId)!;
        return [
          a.run.name,
          t(`pipework.run.froms.${a.run.use}.${k.from}`),
          k.step,
          v.mark,
          v.product.name,
          v.product.code,
          k.parentMark ?? t('pipework.mount.start'),
          k.parentEndNumber,
          k.ownEndNumber,
          pipeMm(v.ends[v.part.own]!.insertMm),
          pipeMm(v.lengthMm),
          pipeMm(v.part.trimMm),
          pipeMm(v.slopePct),
          k.source?.kind === 'stock'
            ? x('fromStock')
            : (k.sourceMark ?? (v.part.plainMm === null ? x('fromNew') : null)),
          v.part.note,
          issues.get(v.part.id)?.join(' · ') ?? null,
        ];
      }),
      [24, 26, 10, 12, 32, 18, 22, 14, 14, 16, 15, 16, 12, 19, 32, 48],
    );
    const pipeMarks = new Map(steps.map(({ piece: v }) => [v.part.id, v.mark]));
    add(
      'pipeEnds',
      ['mark', 'endNo', 'joint', 'profile', 'x', 'y', 'z', 'invert', 'mate', 'mateEnd', 'insertMm'],
      steps.flatMap(({ piece: v }) =>
        v.ends.map((e) => [
          v.mark,
          e.index + 1,
          t(`pipework.joint.${e.spec.joint}`),
          e.profile?.name ?? null,
          ...e.at.map(pipeMm),
          pipeMm(e.invertMm),
          e.mate
            ? (pipeMarks.get(e.mate.partId) ?? null)
            : e.start
              ? t('pipework.mount.start')
              : null,
          e.mate ? e.mate.end + 1 : null,
          pipeMm(e.insertMm),
        ]),
      ),
      [12, 12, 20, 22, 14, 14, 22, 23, 22, 16, 16],
    );
    add(
      'pipeCuts',
      ['no', 'item', 'code', 'origin', 'length', 'cutList', 'cutCount', 'kerf', 'left', 'use'],
      bill.cuts.map((c, i) => [
        i + 1,
        c.product.name,
        c.product.code,
        x(c.source === 'stock' ? 'fromStock' : 'fromNew'),
        pipeMm(c.lengthMm),
        c.uses
          .map((u) => u.mark + ' · ' + round(u.lengthMm, 2).toLocaleString('cs-CZ'))
          .join(' + '),
        c.cuts,
        pipeMm(c.kerfMm),
        pipeMm(c.leftMm),
        c.leftMm === null
          ? null
          : c.leftMm < -0.05
            ? t('pipework.bill.issue.over')
            : c.leftMm <= 0.05
              ? null
              : x(c.waste ? 'waste' : 'rest'),
      ]),
      [10, 32, 18, 18, 16, 48, 14, 19, 16, 24],
    );
    const cuts = earthMaterials(p).map((v) => ({ cut: earthingCut(p, v), z: marks.conductor(v) }));
    const plain = cuts.filter((c) => c.cut.stock);
    add(
      'earthCuts',
      ['no', 'conductor', 'from', 'lengthM', 'pieces', 'leftM', 'use'],
      plain.flatMap(({ cut, z }) =>
        cut.bins.map((b): Row => [
          `${z}-R${b.no}`,
          cut.material,
          b.item.name || t(`earthwork.cut.kinds.${b.item.kind}`),
          m(b.mm),
          b.pieces
            .map((n) => {
              const v = cut.pieces.find((c) => c.no === n)!;
              const lap = v.lapMm
                ? `, ${t('earthwork.cut.pieceLap', { v: v.lapMm.toLocaleString('cs-CZ') })}`
                : '';
              return `${z}-${n} (${m(v.mm).toLocaleString('cs-CZ')} m${lap})`;
            })
            .join(', '),
          m(b.restMm),
          b.restMm > 0.5 ? x(b.waste ? 'waste' : 'rest') : null,
        ]),
      ),
      [12, 24, 24, 14, 70, 14, 14],
    );
    const { joints } = earthingNetwork(p);
    add(
      'joints',
      ['mark', 'joint', 'floor', 'x', 'y', 'z', 'clamp', 'count', 'protection', 'gaps'],
      joints.map((j) => {
        const { protection, clamp } = j.detail ?? {};
        return [
          marks.joint(j.nodeId),
          t(`earthwork.kind.${j.kind}`),
          p.floors[j.at.floorId]?.name ?? null,
          round(j.at.x, 0),
          round(j.at.y, 0),
          round(j.at.zMm, 0),
          clamp ? [clamp.name, clamp.code].filter(Boolean).join(' ') : null,
          clamp ? j.clamps.fitted : null,
          protection?.kind === 'product'
            ? protectionNames(j.detail)
            : t(`earthwork.protection.${protection?.kind ?? 'unset'}`),
          j.issues.map((c) => t(`earthwork.issue.${c}`)).join(' '),
        ];
      }),
      [10, 18, 18, 12, 12, 14, 30, 10, 26, 50],
    );
    const tr = (k: string, v?: Record<string, unknown>) => t(k, v ?? {});
    add(
      'clamps',
      ['mark', 'joint', 'clamp', 'axisFrom', 'fromStart', 'toEnd', 'state', 'check'],
      joints.flatMap((j) => {
        const mark = marks.joint(j.nodeId);
        const { clamp } = j.detail ?? {};
        const facts = [...clampFacts(j, tr), ...ruleFacts(j, tr)].join('; ');
        return j.clamps.bodies.map((v, i): Row => [
          `${mark}-${v.mark}`,
          t(`earthwork.kind.${j.kind}`),
          clamp ? [clamp.name, clamp.code].filter(Boolean).join(' ') : null,
          v.axisMm,
          v.startMm,
          v.endMm,
          t(`earthwork.clamps.${v.fitted ? 'on' : 'off'}`),
          i ? null : facts,
        ]);
      }),
      [10, 18, 30, 16, 16, 16, 12, 90],
    );
    add(
      'clampRules',
      ['item', 'origin', 'detail', 'value', 'level', 'dataSource', 'gaps'],
      (p.earthwork?.rules ?? []).map((r) => [
        r.name,
        t(`earthwork.rules.origins.${r.origin}`),
        t(`earthwork.rules.params.${r.param}`),
        r.value,
        t(`earthwork.rules.levels.${r.level}`),
        ruleSource(r, tr) || t('earthwork.rules.noSource'),
        earthRuleGaps(r)
          .map((k) => t(`earthwork.rules.gap.${k}`))
          .join(', '),
      ]),
      [30, 12, 34, 10, 16, 70, 50],
    );
    add(
      'leads',
      ['mark', 'item', 'purpose', 'lengthM', 'floor', 'x', 'y', 'z', 'height', 'gaps'],
      earthLeads(p).map((v) => [
        marks.lead(v.lead.id),
        v.lead.name,
        t(`earthwork.lead.purposes.${v.lead.purpose}`),
        m(v.mm),
        v.end ? (p.floors[v.end.floorId]?.name ?? null) : null,
        v.end && round(v.end.x, 0),
        v.end && round(v.end.y, 0),
        v.end && round(v.end.zMm, 0),
        v.heightMm === null ? null : round(v.heightMm, 0),
        v.issues.map((c) => t(`earthwork.lead.issue.${c}`)).join(' '),
      ]),
      [10, 28, 22, 14, 18, 12, 12, 14, 18, 50],
    );
  }
  // výrobce a zdroj údajů zvlášť od stavebních vlastností
  add(
    'products',
    ['item', 'maker', 'code', 'dataSource', 'date'],
    [
      ...(f?.blockTypes ?? []).map((v): Row => [v.name, v.maker, v.code, v.source, v.date]),
      ...(f?.sheets ?? []).map((v): Row => [v.name, v.maker, null, v.source, null]),
      ...(f?.barTypes ?? []).map((v): Row => [
        `${v.name} ⌀${v.diameterMm}`,
        null,
        null,
        v.source,
        null,
      ]),
      ...(p.earthwork?.details ?? []).map((v): Row => [
        v.name,
        null,
        v.clamp?.code ?? null,
        v.source,
        null,
      ]),
    ]
      .map((r) => r.map((v) => (v === '' ? null : v)))
      .filter((r) => r.slice(1).some((v) => v !== null)),
    [36, 24, 18, 60, 14],
  );
  return sheets;
}

/** Stejné texty za sebou jako jeden s počtem. */
export function grouped(list: readonly string[]): string[] {
  const out = new Map<string, number>();
  for (const v of list) out.set(v, (out.get(v) ?? 0) + 1);
  return [...out].map(([v, n]) => (n > 1 ? `${n}× ${v}` : v));
}

/** Neúplný výstup to má i v názvu souboru. */
export function foundationFileName(p: Project, base: string, t: TFunction): string {
  const { rows, open } = foundationReport(p);
  return `${base}${open || !rows.length ? ` – ${t('foundation.sheet.draft')}` : ''}`;
}

export const foundationWorkbook = (
  p: Project,
  options: FoundationExport,
  t: TFunction,
  now?: Date,
): Uint8Array => writeXlsx(foundationSheets(p, options, t, now));
