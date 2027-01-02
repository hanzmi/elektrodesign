import { IfcError, compareProjects, readIfc } from '@ed/io';
import { backupActions, listBackups, readBackup } from './backups';
import {
  RESISTIVITY_SOURCE,
  TRIP_SOURCE,
  cableSizing,
  loadReport,
  findObjects,
  nextPanelDeviceLabel,
  protectionReport,
  costToFinish,
  materialBalance,
  siteSpending,
  foundationReport,
  roofLines,
  stairLines,
  lineCost,
} from '@ed/electrical';
import { productRows } from './productRows';
import { checkNewProducts, deriveProducts } from './mcpProducts';
import * as alarm from './mcpAlarm';
import { pipeProposal, pipeView, radonView } from './mcpPipework';
import { handoverRows } from './knxHandover';
import { etsFile, participantRows } from './knxParticipants';
import { simulation } from './mcpKnxSim';
import * as net from './mcpNetwork';
import { objectIndex } from './objectSearch';
import * as auto from './mcpAutomation';
import { products } from './editor/masonryProducts';
import { cableOptions } from './networkCables';
import {
  CATALOG_CATEGORIES,
  DEFAULT_CATALOG_CZ,
  dinProduct,
  dinProducts,
  extraProducts,
} from '@ed/catalog';
import { WIFI_DEFAULTS, rackCheck, rackModels, wifiCoverage } from '@ed/lowvoltage';
import { patchListOf } from './export/rack-docs';
import { type Proposal, proposal, wiringProposal } from './mcpData';
import { comparator } from './mcpCompare';
import { exportDocument } from './mcpDocuments';
import { editProposal, outcome } from './mcpEdit';
import { listProposals } from './mcpHistory';
import { routingProposal } from './mcpRouting';
import type { RoutingOptions } from '@ed/electrical';
function options(opts?: RoutingOptions) {
  if (!opts) throw Error('Chybí nastavení tras.');
  return opts;
}
import { stripItem, readStrip } from './stripTypes';
import {
  type ActualRow,
  MAIN_BREAKER_CURRENT_SOURCE,
  MAIN_BREAKER_RATINGS_SOURCE,
  type BomLine,
  type CostPart,
  actualCosts,
  compareOffers,
  entityBom,
  filterBom,
  planStripLinks,
  stripFeeds,
  orphanPrices,
  projectCost,
  statusChanges,
} from '@ed/electrical';
import { finishMaterials, finishScopeText, packsOf } from './finishText';
import { bomFor, bomRow, roomComparison, statusName } from './bomView';
import { routedFor, tableFor } from './editor/routing';
import i18n from './i18n';
import { emptyDrawingSet } from '@ed/core';
import { sectionThrough } from '@ed/electrical';
import { clipOf, frameCamera, frameSvg } from './export/clip';
import { drawSet, setWarnings } from './export/drawing-set';
import {
  circuitTable,
  panelCheck,
  panelDeviceLinks,
  panelOverview,
  panelWiring,
  railWidth,
} from '@ed/electrical';
import { poeReport } from '@ed/lowvoltage';
import {
  earthRuleGaps,
  earthRuleMatrix,
  earthingNetwork,
  earthingQuantities,
  energyReport,
  energyYear,
  pvWiring,
  resolveEnergy,
  constructionU,
  floorHeating,
  heatLoss,
  proposeFloorHeating,
  airBalance,
  irrigationZones,
  serviceQuantities,
  heatSource,
  pipeSizing,
  proposeRadiators,
  radiatorReport,
  saveUnit,
  serviceReport,
  wallKey,
} from '@ed/services';
import {
  masonryCorners,
  buildingModel,
  WALK,
  cameraInside,
  floorUnder,
  safeSpot,
  standsFree,
  startSpot,
  walkTo,
  walkWorld,
  buildingSection,
  placedBuildingModel,
  buildingScene,
  absoluteTime,
  equipmentIssues,
  equipmentModel,
  equipmentOutline,
  equipmentRoomId,
  plotReport,
  terrainAt,
  patchAreaM2,
  projectSun,
  sceneRevision,
  shadowLengthMm,
  sunSetup,
  visualScene,
  masonryPlan,
  finishQuantities,
  foundationGaps,
  blockFill,
  blockRebarKg,
  foundationRebar,
  blockLayout,
  foundationBlocks,
  foundationMeshes,
  outlineGaps,
  foundationOrders,
  proposeLayer,
  foundationTakeoff,
  supplyOf,
  foundationLevels,
  foundationPlan,
  foundationProbe,
  unalignedFloors,
  foundationTrace,
  faceTilt,
  pvSurfaces,
  roofSites,
  roofTakeoff,
  stairTakeoff,
  type StairTakeoff,
  masonryQuantities,
  ringTotals,
  masonryView,
  rowBalance,
  openingSchedule,
} from '@ed/geometry';
import {
  earthLeads,
  earthMaterials,
  clampDrawing,
  clampFacts,
  earthingCut,
  earthingPurchase,
  proposeEarthCut,
  earthingReport,
  foundationMarks,
  foundationRevision,
  ruleFacts,
  dcBalance,
  ledChannelLoads,
  isCollision,
  spaceCheck,
  HIDDEN_LAYERS,
  buildTimeline,
  buildView,
  hiddenBranch,
  hiddenLines,
  stripReport,
} from '@ed/electrical';
import type { z } from 'zod';
import {
  constructionMm,
  constructionUse,
  outdatedWalls,
  surfaceKey,
  costStatuses,
  editorCommands,
  isCompany,
  type Project,
  type Id,
  type Invoice,
  type WallType,
  createUlidGenerator,
  emptyPlot,
  DEFAULT_PRESENTATION,
  buildPlanOf,
  isPrivateField,
  modelUsers,
} from '@ed/core';
import {
  type StripPathOptions,
  diffBuilding,
  pickBuilding,
  resolveFloorRooms,
  stripPaths,
} from '@ed/geometry';
import { type ItemOf, knxFunctionReport, lightGaps, roomLight } from '@ed/electrical';
import { type Comparable, type Feature, features } from './mcpFeatures';
import {
  groupMix,
  lightQuality,
  lightingResult,
  roomDaylight,
  roomLighting,
  roomReflections,
  sceneSettings,
  yearlyKwh,
} from './roomLighting';

type Handlers = {
  [K in Feature]: (
    p: Project,
    itemOf: ItemOf,
    args: z.infer<(typeof features)[K]['schema']>,
    opts?: RoutingOptions,
    library?: typeof DEFAULT_CATALOG_CZ.items,
  ) => K extends
    | 'preview_cabling'
    | 'preview_alarm'
    | 'preview_circuits'
    | 'preview_phase_balance'
    | 'preview_cable_remedy'
    | 'preview_route_network'
    | 'preview_pipes'
    | 'preview_strip_swap'
    | 'preview_replace_product'
    | 'preview_bulk_edit'
    | 'preview_create_backup'
    ? Proposal
    : K extends 'preview_restore_backup'
      ? Promise<Proposal>
      : (typeof features)[K]['mode'] extends 'read'
        ? unknown
        : { operations: object[] };
};
/** Jen zálohy otevřeného projektu; odkaz MCP k jiným stavbám přístup nedává. */
async function ownBackup(p: Project, backupId: string) {
  const meta = (await listBackups(p.id)).find((b) => b.key === backupId);
  if (!meta) throw Error('Neznámá záloha ' + backupId);
  if (meta.reason === 'unreadable') throw Error('Nečitelná data nelze obnovit ani porovnat.');
  const { project, missing } = await readBackup(backupId);
  const diff = compareProjects(p, project).filter((d) => d.group !== 'records');
  return {
    savedAt: meta.savedAt,
    reason: meta.reason,
    name: project.name,
    identical: !diff.length,
    diff,
    missingAssets: missing.length,
  };
}
const backupProposal = (
  project: Project,
  lines: string[],
  perform: () => Promise<void>,
): Proposal => ({ project, commands: [], lines, perform, proposalId: crypto.randomUUID() });
const page = <T>(rows: T[], { offset, limit }: { offset: number; limit: number }) => ({
  total: rows.length,
  offset,
  items: rows.slice(offset, offset + limit),
});
/** Návrh ze zvoleného nástroje bez odeslání ke schválení. Soukromé příkazy odmítne. */
function draftProposal(name: Comparable, p: Project, args: unknown, opts: RoutingOptions) {
  switch (name) {
    case 'preview_edit':
      return editProposal(p, args, opts);
    case 'preview_changes':
      return proposal(p, args);
    case 'preview_wiring':
      return wiringProposal(p, args, opts);
    case 'preview_routing':
      return routingProposal(p, args, opts);
    default: {
      const next = runFeature(name, p, opts.itemOf, args, opts);
      return 'operations' in next ? editProposal(p, next, opts) : next;
    }
  }
}
const czk = <T extends number | null>(cents: T) => (cents === null ? null : cents / 100) as T;
const linesOf = (p: Project, opts?: RoutingOptions, library?: typeof DEFAULT_CATALOG_CZ.items) =>
  bomFor(
    p,
    { ...DEFAULT_CATALOG_CZ, items: library ?? DEFAULT_CATALOG_CZ.items },
    tableFor(p, options(opts)),
  ).lines;
function actuals(
  p: Project,
  lines: readonly BomLine[],
  roomId: string | undefined,
  invoices: readonly Invoice[],
) {
  if (roomId && roomId !== 'none' && !p.rooms[roomId as Id])
    throw Error('Neznámá místnost ' + roomId);
  return actualCosts(p, lines, roomId ?? null, invoices);
}
const actualFields = (p: Project, r: ActualRow) => ({
  key: r.key,
  name: r.line ? bomRow(p, r.line, i18n.t).name : r.name,
  /** Položka už ve výkazu není. */
  removed: !r.line,
  planQty: r.planQty,
  planCzk: czk(r.planCents),
});
/** Plán proti fakturám. Volá se jen se souhlasem pro deník a faktury. */
export function invoicePlan(
  p: Project,
  { roomId, offset, limit }: { roomId?: string | undefined; offset: number; limit: number },
  opts: RoutingOptions,
  library: typeof DEFAULT_CATALOG_CZ.items,
) {
  const result = actuals(p, linesOf(p, opts, library), roomId, p.invoices ?? []);
  return {
    vatIncluded: !isCompany(p),
    planCzk: czk(result.planCents),
    billedCzk: czk(result.billedCents),
    sharedCzk: czk(result.sharedCents),
    unassignedCzk: czk(result.unassignedCents),
    unpriced: result.unpriced,
    ...page(
      result.rows.map((r) => ({
        ...actualFields(p, r),
        billedCzk: czk(r.billedCents),
        sharedCzk: czk(r.sharedCents),
        leftCzk: czk(r.leftCents),
      })),
      { offset, limit },
    ),
  };
}
export function siteSpendingPlan(
  p: Project,
  opts: RoutingOptions,
  library: typeof DEFAULT_CATALOG_CZ.items,
) {
  const s = siteSpending(p);
  const f = costToFinish(p, linesOf(p, opts, library));
  return {
    vatIncluded: !isCompany(p),
    invoicesCzk: czk(s.invoiceCents),
    otherCzk: czk(s.cashCents),
    totalCzk: czk(s.totalCents),
    paidCzk: czk(s.paidCents),
    ownHours: s.ownHours,
    ownWorkCzk: czk(s.ownWorkCents),
    leftCzk: czk(f.leftCents),
    forecastCzk: czk(f.forecastCents),
    unassignedCzk: czk(f.unassignedCents),
    unpriced: f.unpriced.map((r) => r.key),
    overrun: f.overrun.map((r) => ({ key: r.key, overCzk: czk(-r.leftCents) })),
    material: materialBalance(p),
  };
}
const handlers: Handlers = {
  compare_alternatives(p, _item, { alternatives }, opts, library) {
    if (new Set(alternatives.map((a) => a.name)).size !== alternatives.length)
      throw Error('Alternativy musí mít různé názvy.');
    const routing = options(opts);
    const compared = comparator(p, routing, library ?? DEFAULT_CATALOG_CZ.items);
    return {
      base: compared.base,
      alternatives: alternatives.map(({ name, tool, args }) => {
        try {
          const next = draftProposal(tool, p, args, routing);
          return { name, tool, ok: true, ...compared.result(outcome(next)) };
        } catch (e) {
          // jedna neproveditelná alternativa nezahodí ostatní
          return { name, tool, ok: false, error: e instanceof Error ? e.message : String(e) };
        }
      }),
    };
  },
  list_proposals: async (p, _item, args) =>
    page(
      (await listProposals(p.id)).map(({ projectId: _, ...row }) => row),
      args,
    ),
  export_document: (p, _item, args, opts, library) =>
    exportDocument(p, args, options(opts), undefined, {
      ...DEFAULT_CATALOG_CZ,
      items: library ?? DEFAULT_CATALOG_CZ.items,
    }),
  async list_backups(p, _item, { offset, limit }) {
    const rows = await listBackups(p.id);
    return {
      total: rows.length,
      offset,
      items: rows.slice(offset, offset + limit).map((b) => ({
        backupId: b.key,
        savedAt: b.savedAt,
        reason: b.reason,
        name: b.name,
        ...b.counts,
      })),
    };
  },
  compare_backup: (p, _item, { backupId }) => ownBackup(p, backupId),
  preview_create_backup: (p) =>
    backupProposal(p, [i18n.t('backup.proposeCreate')], async () => {
      if (!backupActions.create) throw Error('Editor není připravený.');
      await backupActions.create();
    }),
  async preview_restore_backup(p, _item, { backupId }) {
    const result = await ownBackup(p, backupId);
    const lines = [
      i18n.t('backup.proposeRestore', {
        date: new Date(result.savedAt).toLocaleString('cs-CZ'),
      }),
      ...result.diff.map(
        (d) => i18n.t('backup.group.' + d.group) + ': ' + i18n.t('backup.diff', { ...d }),
      ),
      ...(result.missingAssets
        ? [i18n.t('backup.missingAssets', { count: result.missingAssets })]
        : []),
    ];
    return {
      ...backupProposal(p, lines, async () => {
        if (!backupActions.restore) throw Error('Editor není připravený.');
        await backupActions.restore(backupId);
      }),
      impact: result,
    };
  },
  list_products(p, itemOf, { search, catalog, offset, limit }, _opts, library) {
    const codes = new Set([...DEFAULT_CATALOG_CZ.items, ...p.catalogItems].map((v) => v.code));
    const rows = productRows(
      p,
      library ?? Array.from(codes).flatMap((code) => itemOf(code) ?? []),
      search,
      catalog,
    );
    return { total: rows.length, offset, items: rows.slice(offset, offset + limit) };
  },
  preview_add_din(p, _item, { panelId, modelCode, label }) {
    const model = dinProduct(p, modelCode);
    if (!model) throw Error('Neznámý model DIN ' + modelCode);
    return {
      operations: [
        {
          action: 'update',
          entity: 'command',
          data: {
            type: 'panelDevice.add',
            payload: {
              panelId,
              modelCode,
              kind: model.kind,
              label: label ?? nextPanelDeviceLabel(p, panelId as Id, model.kind),
            },
          },
        },
      ],
    };
  },
  list_rack_models: (p) => rackModels(p),
  find_objects(p, itemOf, { query, kinds, offset, limit }) {
    const found = findObjects(objectIndex(p, itemOf, i18n.t), query).filter(
      (o) => !kinds || kinds.includes(o.kind),
    );
    return {
      total: found.length,
      offset,
      items: found.slice(offset, offset + limit).map(({ tail: _, ...o }) => ({
        ...o,
        floor: o.floorId && (p.floors[o.floorId]?.name ?? null),
      })),
    };
  },
  list_product_catalogs(p) {
    const extras = extraProducts(p);
    return {
      categories: CATALOG_CATEGORIES,
      series: [...DEFAULT_CATALOG_CZ.series, ...extras.filter((v) => v.catalog === 'series')],
      blocks: [...products, ...extras.filter((v) => v.catalog === 'block')],
      cables: { data: cableOptions(p, 'data'), coax: cableOptions(p, 'coax') },
      din: dinProducts(p),
      rack: rackModels(p).map((v) => ({ code: v.code, kind: v.kind })),
      custom: extras.map((v) => ({ code: v.code, catalog: v.catalog })),
    };
  },
  preview_add_rack_device: (_p, _i, payload) => ({
    operations: [
      { action: 'update', entity: 'command', data: { type: 'rackDevice.add', payload } },
    ],
  }),
  preview_products(p, itemOf, { items }) {
    checkNewProducts(p, itemOf, items);
    return {
      operations: [
        {
          action: 'update',
          entity: 'command',
          data: { type: 'catalog.saveItems', payload: { items } },
        },
      ],
    };
  },
  preview_add_switch: (_p, _item, args) => ({
    operations: [
      {
        action: 'update',
        entity: 'command',
        data: { type: 'rackDevice.add', payload: { ...args, kind: 'switch' } },
      },
    ],
  }),
  preview_add_devices: (_p, _item, { devices }) => ({
    operations: devices.map((data, i) => ({
      action: 'create',
      entity: 'device',
      tempId: '$device' + i,
      data,
    })),
  }),
  preview_catalog_items: (p, itemOf, { items }) => ({
    operations: [
      {
        action: 'update',
        entity: 'command',
        data: { type: 'catalog.saveItems', payload: { items: deriveProducts(p, itemOf, items) } },
      },
    ],
  }),

  preview_switch_port(_p, _item, { switchDeviceId, port, ...fields }) {
    if (!Object.keys(fields).length) throw Error('Chybí nastavení portu.');
    return {
      operations: [
        {
          action: 'update',
          entity: 'command',
          data: {
            type: 'rackDevice.update',
            payload: { id: switchDeviceId, switchPort: { port, ...fields } },
          },
        },
      ],
    };
  },
  preview_rack_size(_p, _item, { rackId, ...fields }) {
    if (!Object.keys(fields).length) throw Error('Chybí rozměry racku.');
    return {
      operations: [
        {
          action: 'update',
          entity: 'command',
          data: { type: 'rack.update', payload: { id: rackId, ...fields } },
        },
      ],
    };
  },
  list_racks: (p, _, a) => net.racks(p, a),
  list_ports: (p, _, a) => net.ports(p, a),
  list_network: (p, _, a, o) => net.network(p, options(o), a, 'list'),
  validate_network: (p, _, a, o) => net.network(p, options(o), a, 'validate'),
  bill_of_materials(p, _item, args, opts, library) {
    const catalog = { ...DEFAULT_CATALOG_CZ, items: library ?? DEFAULT_CATALOG_CZ.items };
    const bom = bomFor(p, catalog, tableFor(p, options(opts)));
    const { roomId, entityId, group, offset, limit } = args;
    if (roomId && roomId !== 'none' && !p.rooms[roomId as Id])
      throw Error('Neznámá místnost ' + roomId);
    if (
      entityId &&
      ![p.devices, p.assemblies, p.walls, p.openings, p.panelDevices, p.rackDevices].some((map) =>
        Object.hasOwn(map, entityId),
      )
    )
      throw Error('Neznámý prvek ' + entityId);
    let lines = entityId ? entityBom(p, bom.lines, entityId as Id) : bom.lines;
    if (roomId) lines = filterBom(lines, (s) => (s.roomId ?? 'none') === roomId);
    if (group) lines = lines.filter((l) => l.spec.group === group);
    const { rows, ...totals } = roomComparison(p, lines, i18n.t);
    return {
      total: lines.length,
      offset,
      items: lines.slice(offset, offset + limit).map((line) => {
        const row = bomRow(p, line, i18n.t);
        const { sources, spec, name, key, trade, unit, qty, missing, price, own, source, cost } =
          row;
        const { group, ...parameters } = spec;
        return {
          key,
          group,
          trade,
          name,
          qty,
          unit,
          missing,
          priceCzk: price,
          ownPrice: own,
          priceSource: source,
          priceInfo: row.info,
          totalCzk: cost === null ? null : czk(cost),
          parameters:
            'code' in parameters && 'item' in parameters
              ? {
                  code: parameters.code,
                  category: parameters.item?.category ?? null,
                  manufacturer: parameters.item?.manufacturer ?? null,
                  orderCode: parameters.item?.orderCode ?? null,
                }
              : parameters,
          ...(args.sources ? { sources } : {}),
        };
      }),
      vatIncluded: !isCompany(p),
      materialCzk: czk(totals.materialCents),
      workCzk: czk(totals.workCents),
      totalCzk: czk(totals.totalCents),
      unpriced: totals.unpriced,
      missing: totals.missing,
      comparison: {
        rooms: rows.map((r) => ({
          roomId: r.id,
          name: r.name,
          materialCzk: czk(r.material),
          workCzk: czk(r.work),
        })),
        sumCzk: czk(totals.sumCents),
        roundingCzk: czk(totals.roundingCents),
        mismatched: totals.mismatched,
      },
      issues: bom.issues,
      finishIssues: bom.finishIssues,
    };
  },
  cost_report(p, _item, { only, offset, limit }, opts, library) {
    const lines = linesOf(p, opts, library);
    const cost = projectCost(p, lines);
    const names = new Map(lines.map((l) => [l.key, bomRow(p, l, i18n.t)]));
    const wanted = only && new Set(cost[only]);
    const rows = cost.rows.filter((r) => !wanted || wanted.has(r.key));
    const part = (v: CostPart) =>
      !isCompany(p)
        ? {
            costCzk: czk(v.costCents),
            reserveCzk: czk(v.reserveCents),
            totalCzk: czk(v.netCents),
          }
        : {
            costCzk: czk(v.costCents),
            saleCzk: czk(v.saleCents),
            marginCzk: czk(v.marginCents),
            marginPct: v.marginPct,
            reserveCzk: czk(v.reserveCents),
            netCzk: czk(v.netCents),
            vatCzk: czk(v.vatCents),
            grossCzk: czk(v.grossCents),
          };
    const company = isCompany(p);
    if (!company && only === 'unsold') throw Error('Prodejní ceny jsou jen v režimu firmy.');
    return {
      mode: company ? 'company' : 'selfBuild',
      vatIncluded: !company,
      settings: p.costSettings ?? {},
      summary: { material: part(cost.material), work: part(cost.work), total: part(cost.total) },
      unpriced: cost.unpriced.length,
      ...(company ? { unsold: cost.unsold.length } : {}),
      incomplete: cost.incomplete,
      orphanPrices: orphanPrices(p, lines),
      ...page(
        rows.map((r) => ({
          key: r.key,
          name: names.get(r.key)!.name,
          unit: names.get(r.key)!.unit,
          work: r.work,
          qty: r.qty,
          wastePct: r.wastePct,
          packQty: r.packQty,
          buyQty: r.buyQty,
          buyFrom: r.buyFrom,
          priceCzk: r.price,
          priceSource: r.source,
          priceInfo: r.info,
          ...(r.work ? { minutes: p.costItems?.[r.key]?.minutes ?? null } : {}),
          costCzk: czk(r.costCents),
          ...(company
            ? {
                offerId: p.costItems?.[r.key]?.offerId ?? null,
                salePriceCzk: r.sale,
                ownSale: r.ownSale,
                saleCzk: czk(r.saleCents),
              }
            : {}),
        })),
        { offset, limit },
      ),
    };
  },
  compare_offers(p, _item, { offerIds, offset, limit }, opts, library) {
    const lines = linesOf(p, opts, library);
    const result = compareOffers(p, lines, offerIds as Id[] | undefined);
    return {
      offers: result.offers.map(({ offer: { items, ...offer }, ...v }) => ({
        ...offer,
        items: items.length,
        totalCzk: czk(v.totalCents),
        commonCzk: czk(v.commonCents),
        missing: v.missing,
        extra: v.extra,
      })),
      common: result.common,
      ...page(
        result.rows.map((r) => ({
          key: r.key,
          name: bomRow(p, r.line, i18n.t).name,
          currentPriceCzk: r.current.price,
          priceSource: r.current.source,
          cells: r.cells.map(
            (c) =>
              c && {
                priceCzk: c.priceCzk,
                totalCzk: czk(c.cents),
                best: c.best,
                changeCzk: c.changeCzk,
              },
          ),
        })),
        { offset, limit },
      ),
    };
  },
  procurement_report(p, _item, { roomId, ...paging }, opts, library) {
    // faktury se nečtou, patří pod zvláštní souhlas
    const { rows, planCents, unpriced } = actuals(p, linesOf(p, opts, library), roomId, []);
    return {
      vatIncluded: !isCompany(p),
      planCzk: czk(planCents),
      unpriced,
      statuses: costStatuses(p).map((s) => ({ ...s, name: statusName(s, i18n.t) })),
      ...page(
        rows.map((r) => ({
          ...actualFields(p, r),
          ordered: r.ordered,
          delivered: r.delivered,
          installed: r.installed,
          statusId: r.statusId,
          mixedStatus: r.mixedStatus,
        })),
        paging,
      ),
    };
  },
  preview_item_status(p, _item, { keys, statusId, roomId }, opts, library) {
    const rows = new Map(
      actuals(p, linesOf(p, opts, library), roomId, []).rows.map((r) => [r.key, r]),
    );
    return {
      operations: [...new Set(keys)].flatMap((key) => {
        const row = rows.get(key);
        if (!row) throw Error('Položka ve výkazu není: ' + key);
        return statusChanges(p, row, statusId).map((payload) => ({
          action: 'update',
          entity: 'command',
          data: { type: 'procurement.set', payload },
        }));
      }),
    };
  },
  cable_sizing(p, itemOf, { deviceId, circuit, status, tables, offset, limit }, opts) {
    const routing = options(opts);
    if (deviceId && !p.devices[deviceId as Id]) throw Error('Neznámý prvek ' + deviceId);
    const report = cableSizing(p, {
      itemOf,
      profile: routing.profile,
      cables: tableFor(p, routing).rows,
    });
    const rows = report.rows.filter(
      (r) =>
        (!deviceId || r.deviceId === deviceId) &&
        (!circuit || r.circuit === circuit) &&
        (!status || r.drop.status === status || r.load.status === status),
    );
    const { ampacity, ...settings } = report.settings;
    return {
      voltageDropSource: report.source,
      ampacitySource: report.settings.source,
      settings: tables ? report.settings : { ...settings, ampacityRows: ampacity.length },
      ...page(rows, { offset, limit }),
    };
  },
  network_bom: (p, _, _a, o) => net.network(p, options(o), { offset: 0, limit: 50 }, 'bom'),
  poe_report: net.poe,
  protection_report(p, itemOf, { panelId, status, offset, limit }, opts) {
    if (panelId && !Object.hasOwn(p.panels, panelId)) throw Error('Neznámý rozvaděč ' + panelId);
    const routing = options(opts);
    const { settings, breakers, spds } = protectionReport(p, {
      itemOf,
      profile: routing.profile,
      cables: tableFor(p, routing).rows,
    });
    const here = (x: { panelId: string }) => !panelId || x.panelId === panelId;
    return {
      settings,
      resistivitySource: RESISTIVITY_SOURCE,
      tripSource: TRIP_SOURCE,
      spds: spds.filter((s) => here(s) && (!status || s.status === status)),
      ...page(
        breakers.filter(
          (b) =>
            here(b) &&
            (!status || [b.loop?.status, b.breaking.status, b.selectivity.status].includes(status)),
        ),
        { offset, limit },
      ),
    };
  },
  rack_check(p, itemOf, { rackId }) {
    if (rackId && !Object.hasOwn(p.racks, rackId)) throw Error('Neznámý rack ' + rackId);
    return Object.values(p.racks)
      .filter((x) => !rackId || x.id === rackId)
      .map((x) => rackCheck(p, x.id, itemOf));
  },
  patch_list(p, itemOf, { rackId, offset, limit }, opts) {
    if (rackId && !Object.hasOwn(p.racks, rackId)) throw Error('Neznámý rack ' + rackId);
    const byCode = { get: (code: string) => itemOf(code) ?? undefined };
    const list = patchListOf(p, tableFor(p, options(opts)).rows, byCode, rackId as Id | undefined);
    return { ...page(list.rows, { offset, limit }), links: list.links };
  },
  panel_overview(p, itemOf, { panelId }, opts) {
    if (panelId && !Object.hasOwn(p.panels, panelId)) throw Error('Neznámý rozvaděč ' + panelId);
    const routing = options(opts);
    const cables = tableFor(p, routing).rows;
    return Object.values(p.panels)
      .filter((x) => !panelId || x.id === panelId)
      .map(({ id }) => {
        const { terminals } = panelWiring(
          p,
          id,
          circuitTable(p, id, { itemOf, voltageV: routing.profile.defaults.voltageV, cables }),
        );
        return {
          ...panelOverview(p, id),
          devices: Object.values(p.panelDevices)
            .filter((d) => d.panelId === id)
            .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }))
            .map((d) => ({
              id: d.id,
              label: d.label,
              kind: d.kind,
              modelCode: d.modelCode ?? null,
              locked: d.locked,
              slot: d.slot,
              modules: railWidth(d),
              ...panelDeviceLinks(p, d.id),
              terminals: terminals
                .filter((g) => g.panelDeviceId === d.id)
                .map((g) => ({ label: g.label, conductors: g.conductors, cable: g.cable })),
            })),
        };
      });
  },
  panel_check(p, itemOf, { panelId }, opts) {
    if (panelId && !Object.hasOwn(p.panels, panelId)) throw Error('Neznámý rozvaděč ' + panelId);
    const routing = options(opts);
    const loads = loadReport(p, { itemOf });
    const cables = tableFor(p, routing).rows;
    return Object.values(p.panels)
      .filter((x) => !panelId || x.id === panelId)
      .map(({ id }) => {
        const rows = circuitTable(p, id, {
          itemOf,
          voltageV: routing.profile.defaults.voltageV,
          cables,
        });
        return panelCheck(p, id, { loads, wiring: panelWiring(p, id, rows) });
      });
  },
  load_balance(p, itemOf, { panelId, offset, limit }) {
    if (panelId && !Object.hasOwn(p.panels, panelId)) throw Error('Neznámý rozvaděč ' + panelId);
    const { circuits, ...report } = loadReport(p, { itemOf });
    return {
      ...report,
      currentSource: MAIN_BREAKER_CURRENT_SOURCE,
      ratingsSource: MAIN_BREAKER_RATINGS_SOURCE,
      ...page(
        circuits.filter((c) => !panelId || c.panelId === panelId),
        { offset, limit },
      ),
    };
  },
  preview_phase_balance: (p, itemOf) => auto.phaseBalance(p, itemOf),
  preview_cable_remedy: (p, _, a, o) => auto.cableRemedy(p, options(o), a),
  preview_circuits: (p, _, a, o) => auto.circuits(p, options(o), a),
  preview_route_network: (p, _, a, o) =>
    auto.routeNetwork(p, options(o), a.manualSocketCircuit, a.routesOnly),
  preview_pipes: (p, _, a) => auto.pipes(p, a),
  preview_strip_swap: auto.stripSwap,
  preview_replace_product: auto.replaceProduct,
  preview_bulk_edit: auto.bulkEdit,
  preview_cabling: net.cabling,
  alarm_system: alarm.system,
  alarm_check: (p, itemOf, _, o) => alarm.check(p, itemOf, options(o)),
  preview_alarm: alarm.propose,
  preview_port_link: net.portLink,
  preview_rack_link: net.rackLink,
  wifi_coverage(p, itemOf, { floorId, walls, slab, ...rest }) {
    if (!Object.hasOwn(p.floors, floorId)) throw Error('Neznámé podlaží ' + floorId);
    const given = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
    const options = { ...WIFI_DEFAULTS, ...given, ...(slab && { slab }) };
    options.walls = { ...options.walls };
    for (const [type, material] of Object.entries(walls ?? {}))
      options.walls[type as WallType] = { material, thicknessMm: null };
    const { rooms, aps, band, limitDbm, slabMissing } = wifiCoverage(
      p,
      floorId as Id,
      itemOf,
      options,
    );
    return {
      band,
      limitDbm,
      slabMissing,
      assumptions: options,
      aps: aps.map(({ deviceId, floorId: on, state, eirpDbm }) => ({
        deviceId,
        floorId: on,
        state,
        eirpDbm,
      })),
      rooms: rooms.map(({ roomId, coveredPct, weakestDbm, mainApId }) => ({
        roomId,
        coveredPct,
        weakestDbm,
        mainApId,
      })),
    };
  },
  network_plan: net.plan,
  network_topology: net.topology,
  read_strip_product(_p, _item, { url }) {
    return readStrip(url);
  },
  preview_strip_type(_p, _item, args) {
    return {
      operations: [
        {
          action: 'update',
          entity: 'command',
          data: {
            type: 'catalog.saveItems',
            payload: { items: [stripItem('LED-' + createUlidGenerator().next(), args)] },
          },
        },
      ],
    };
  },
  ets_handover: (p, itemOf, args) => net.page(handoverRows(p, itemOf), args),
  simulate_knx: (p, itemOf, args) => simulation(p, itemOf, args),
  knx_functions: (p, itemOf) => ({
    functions: knxFunctionReport(p, itemOf).map((r) => ({
      ...r.function,
      address: r.address,
      members: r.members.map((e) => e.deviceId),
      issues: r.issues,
    })),
  }),
  knx_participants: (p, itemOf, args) =>
    net.page(
      participantRows(p, itemOf).filter((x) => !args.id || x.id === args.id),
      args,
    ),
  export_ets: (p, itemOf, { format }) => ({ format, content: etsFile(p, format, itemOf) }),
  power_report(p, itemOf, { panelDeviceId, strips }) {
    if (panelDeviceId && !p.panelDevices[panelDeviceId as Id])
      throw Error('Neznámý přístroj ' + panelDeviceId);
    return {
      dc: dcBalance(p, itemOf),
      poe: poeReport(p, itemOf),
      channels: panelDeviceId ? ledChannelLoads(p, itemOf, panelDeviceId as Id) : undefined,
      ...(strips ? { strips: stripReport(p, itemOf) } : {}),
    };
  },
  masonry_plan(p, _item, { wallId, row }) {
    const wall = p.walls[wallId as Id];
    if (!wall) throw Error('Neznámá stěna ' + wallId);
    const { view, draft, levels } = masonryView(p, wall);
    const corners = masonryCorners(view.context, view.wall, draft);
    const plan = masonryPlan(
      view.length,
      wall.heightMm,
      view.openings,
      draft,
      corners,
      levels.base,
    );
    return {
      ...plan,
      settings: draft,
      defaultSettings: !view.settings,
      openings: view.openings,
      wallIds: view.parts.map((part) => part.wall.id),
      pieces: plan.pieces.filter((piece) => !row || piece.row === row),
      balance: rowBalance(plan, draft).filter((x) => !row || x.row === row),
    };
  },
  space_check(p, _item, { collisionsOnly, scene, section, offset, limit }, opts) {
    const report = spaceCheck(p, routedFor(p, options(opts)).list);
    const model = buildingModel(p);
    const collisions = report.items.filter(isCollision);
    return {
      ...page(collisionsOnly ? collisions : report.items, { offset, limit }),
      collisions: collisions.length,
      unused: report.unused,
      noDiameter: report.noDiameter,
      issues: model.issues,
      ...(scene
        ? {
            scene: (() => {
              const { nodes, ...meta } = buildingScene(p);
              return { ...meta, ...page(nodes, { offset, limit }) };
            })(),
          }
        : {}),
      ...(section
        ? {
            section: buildingSection(
              section.projectCoordinates ? placedBuildingModel(p) : model,
              section.from,
              section.to,
            ).map((x) => ({
              kind: x.solid.kind,
              floorId: x.solid.floorId,
              sourceId: x.solid.sourceId,
              name: x.solid.name,
              from: x.from,
              to: x.to,
              z0: x.solid.z0,
              z1: x.solid.z1,
            })),
          }
        : {}),
    };
  },
  service_check(p, _item, { view, pipes, offset, limit }) {
    if (pipes?.preview || pipes?.fill || pipes?.split) return pipeProposal(p, pipes);
    if (view === 'radon') return radonView(p, { offset, limit });
    if (view.startsWith('pipe')) return pipeView(p, view, pipes, { offset, limit });
    const report = serviceReport(p);
    if (view === 'balance') return airBalance(p);
    if (view === 'sizing') {
      const { routes, paths, fans } = pipeSizing(p, report);
      const { waterDemand = 'sum', sizing = {} } = p.serviceSettings ?? {};
      return {
        settings: { waterDemand, sizing },
        fans,
        routes: page(routes, { offset, limit }),
        paths: page(paths, { offset, limit }),
      };
    }
    const rows: object[] =
      view === 'zones'
        ? irrigationZones(p, report)
        : view === 'quantities'
          ? serviceQuantities(p, report).map(({ sources: _sources, ...q }) => q)
          : report[view as 'issues' | 'edges' | 'ports'];
    return { ...page(rows, { offset, limit }), issues: report.issues.length };
  },
  ifc_check(p, _item, { content, ids, all }) {
    let file;
    try {
      file = readIfc(content);
    } catch (e) {
      throw new Error(i18n.t(`ifc.error.${e instanceof IfcError ? e.code : 'format'}`), {
        cause: e,
      });
    }
    const diff = diffBuilding(p, file.data);
    const free = diff.changes.filter((c) => c.state !== 'locked').map((c) => c.id);
    const unknown = ids?.filter((x) => !free.includes(x as Id));
    if (unknown?.length) throw new Error(`Nelze převzít: ${unknown.join(', ')}.`);
    const chosen = all ? free : (ids as Id[] | undefined);
    return {
      schema: file.schema,
      ...diff,
      lost: file.lost.map((l) => ({ ...l, text: i18n.t('ifc.reason.' + l.reason) })),
      ...(chosen?.length && {
        command: {
          type: 'building.merge',
          payload: pickBuilding(file.data, new Set(chosen), p),
        },
      }),
    };
  },
  earthing_check(p, item, { view, strips, layCut, nodeId, offset, limit }) {
    if (strips) return { stripPaths: stripPaths(p, strips as StripPathOptions) };
    if (view === 'inputs') return { earthing: p.earthing ?? {}, earthwork: p.earthwork ?? null };
    if (view === 'joints' || view === 'crossings' || view === 'openEnds' || view === 'bends') {
      const net = earthingNetwork(p);
      return {
        ...page<object>(net[view], { offset, limit }),
        closed: net.closed,
        counts: earthingPurchase(p).counts,
      };
    }
    if (layCut !== undefined)
      return {
        algorithm: 'earth-cut-1',
        input: foundationRevision(p),
        ...proposeEarthCut(p, layCut),
      };
    if (view === 'leads') return page<object>(earthLeads(p), { offset, limit });
    if (view === 'clamps') {
      const marks = foundationMarks(p);
      const tr = (k: string, v?: Record<string, unknown>) => i18n.t(k, v ?? {});
      const rows = earthingNetwork(p).joints.filter((j) => !nodeId || j.nodeId === nodeId);
      return page<object>(
        rows.map((j) => {
          const { bodies, ...clamps } = j.clamps;
          return {
            ...{ nodeId: j.nodeId, mark: marks.joint(j.nodeId), kind: j.kind },
            detail: j.detail?.name ?? null,
            ...{ clamps, issues: j.issues, checked: j.checked },
            bodies: bodies.map((x) => ({ ...x, mark: `${marks.joint(j.nodeId)}-${x.mark}` })),
            ...{ facts: clampFacts(j, tr), rules: ruleFacts(j, tr), norm: j.rules.norm },
            dims: clampDrawing(p, j.nodeId)?.dims.map(({ id, mm }) => ({ id, mm })) ?? [],
          };
        }),
        { offset, limit },
      );
    }
    if (view === 'rules')
      return {
        ...page<object>(
          (p.earthwork?.rules ?? []).map((r) => ({ ...r, gaps: earthRuleGaps(r) })),
          { offset, limit },
        ),
        matrix: earthRuleMatrix(p),
      };
    if (view === 'cut')
      return page<object>(
        earthMaterials(p).map((material) => earthingCut(p, material)),
        { offset, limit },
      );
    if (view === 'purchase')
      return page<object>(
        earthingPurchase(p).lines.map(({ nodeIds: _nodeIds, each: _each, ...x }) => x),
        { offset, limit },
      );
    const report = earthingReport(p, item);
    const rows: object[] =
      view === 'quantities'
        ? earthingQuantities(p).map(({ sources: _sources, ...q }) => q)
        : report[view];
    return {
      ...page(rows, { offset, limit }),
      ...{ gaps: report.gaps, lengthsM: report.lengthsM, clamps: report.clamps },
    };
  },
  energy_check(p, _item, { dayId, slots }) {
    const days = energyReport(p);
    if (dayId !== undefined) {
      const day = days.find((d) => d.id === dayId);
      if (!day) throw new Error('Den energetického modelu neexistuje.');
      return { day };
    }
    return {
      energy: p.energy ?? {},
      days: days.map(({ steps: _steps, ...rest }) => rest),
      surfaces: pvSurfaces(p).map(({ roofId, side, faces }) => ({
        roofId,
        side,
        name: faces[0]!.name,
        tiltDeg: faceTilt(faces[0]!),
      })),
      roof: resolveEnergy(p).fields.flatMap(({ field, layout, issues }) =>
        field.mount
          ? [
              {
                fieldId: field.id,
                issues,
                ...(layout && {
                  unmatched: layout.unmatched,
                  ...(slots
                    ? {
                        slots: layout.slots.map(({ key, anchor, used }) => ({ key, anchor, used })),
                      }
                    : {}),
                  count: layout.count,
                  kwp: layout.kwp,
                  tiltDeg: layout.tiltDeg,
                  azimuthDeg: layout.azimuthDeg,
                }),
              },
            ]
          : [],
      ),
      wiring: pvWiring(p),
      year: energyYear(p),
    };
  },
  foundation_check(
    p,
    _item,
    { probe, trace, installations, layMesh, blockPieces, section, search, offset, limit },
  ) {
    const t = foundationTakeoff(p);
    const plan = probe || trace || installations ? foundationPlan(p) : null;
    const result = {
      foundation: p.foundation ?? null,
      lowestFloorId: t.floorId,
      levels: plan?.levels ?? foundationLevels(p),
      ...(plan &&
        installations && {
          lowerFaceMm: plan.lowerFaceMm,
          installations: plan.routes.filter((r) => r.below),
        }),
      ...(probe &&
        plan && {
          probe: foundationProbe(plan, { x: probe.x, y: probe.y }, probe.toleranceMm),
          unaligned: unalignedFloors(p, plan),
        }),
      ...(trace &&
        plan && {
          trace: foundationTrace(p, plan, trace as Id, probe && { x: probe.x, y: probe.y }),
          unaligned: unalignedFloors(p, plan),
        }),
      strips: t.strips.map(({ strip, walls: _walls, ...x }) => ({ id: strip.id, ...x })),
      slab: t.slab,
      layers: t.layers.map((l, i) => {
        const supply = p.foundation?.layers[i]?.supply;
        return supply ? { ...l, delivery: supplyOf(l.volumeM3, supply) } : l;
      }),
      outlineGaps: outlineGaps(p),
      pours: foundationOrders(p),
      meshes: foundationMeshes(p).map(({ layer, sheet, shapes: _s, keep: _k, check, ...x }) => ({
        id: layer.id,
        name: layer.name,
        sheet: sheet?.name ?? null,
        ...x,
        check: check && { ...check, joints: check.joints.length },
      })),
      ...(layMesh && {
        meshProposal: (({ variants, lowerBound, search }) => ({
          algorithm: 'mesh-2',
          input: foundationRevision(p),
          search,
          lowerBound,
          variants: variants.map((v) => ({
            ...v,
            check: { ...v.check, joints: v.check.joints.length },
          })),
        }))(proposeLayer(p, layMesh as Id)),
      }),
      blocks: (({ walls, issues }) => ({
        walls: walls.map(({ wall, type, shape, ...x }) => ({
          ...wall,
          type: type.name,
          ...x,
          baseMm: shape?.baseMm ?? null,
          topMm: shape?.topMm ?? null,
          sides: shape?.sides ?? null,
        })),
        issues,
        layout: (({ pieces, ...x }) => ({
          ...x,
          laid: pieces.length,
          ...(blockPieces && { pieces: pieces.map(({ polygon: _polygon, ...y }) => y) }),
        }))(blockLayout(p)),
        fill: (({ total, fixedLitres, purchase, tooHigh, ...groups }) => ({
          ...{ total, fixedLitres, purchase, tooHigh },
          ...Object.fromEntries(
            Object.entries(groups).map(([k, v]) => [k, v.map(({ ids: _ids, ...g }) => g)]),
          ),
        }))(blockFill(p)),
      }))(foundationBlocks(p)),
      excavationM3: t.excavationM3,
      rebar: (({ items, issues, cuts, verticalModel }) => ({
        verticalModel,
        items: items.map(({ group, type, points, lines: _lines, ...x }) => ({
          ...{ id: group.id, mark: group.mark, typeId: type.id },
          ...x,
          points: points.length,
        })),
        issues,
        cuts: cuts.map(({ type, plan: { bins, units, optimal }, ...x }) => ({
          ...{ typeId: type.id, units, optimal },
          ...x,
          bins: bins.map((b) => ({ ...b, pieces: b.pieces.map((v) => [v.id, v.mm]) })),
        })),
        estimateKg: Object.fromEntries(blockRebarKg(p)),
      }))(foundationRebar(p)),
      ...(({ rows, materialCents, workCents, ...sums }) => ({
        materials: rows.map(({ line, cost, gaps, facts }) => {
          const { name, unit } = bomRow(p, line, i18n.t);
          const { qty, buyQty, buyFrom, wastePct, packQty, price, work } = cost;
          return {
            ...{ key: line.key, name, unit, qty, priceCzk: price, costCzk: czk(cost.costCents) },
            ...(!work && { buyQty, buyFrom, wastePct, packQty }),
            ...{ gaps, facts },
          };
        }),
        report: { ...sums, materialCzk: czk(materialCents), workCzk: czk(workCents) },
      }))(foundationReport(p)),
      issues: t.issues,
      gaps: foundationGaps(p),
    };
    if (section === undefined) return result;
    // stejná data jako celá odpověď, jen jeden seznam po stránkách
    const rows = section
      .split('.')
      .reduce<unknown>(
        (v, k) =>
          v !== null && typeof v === 'object' && Object.hasOwn(v, k)
            ? (v as Record<string, unknown>)[k]
            : undefined,
        result,
      );
    if (!Array.isArray(rows))
      throw new Error(`Část ${section} není seznam. Použijte cestu k poli, například rebar.items.`);
    const wanted =
      search === undefined ? rows : rows.filter((x) => JSON.stringify(x).includes(search));
    return { section, ...page<unknown>(wanted, { offset, limit }) };
  },
  roof_check(p) {
    const { roofs, issues } = roofTakeoff(p);
    return {
      roofs: roofs.map(({ roof, ...x }) => ({ id: roof.id, name: roof.name, ...x })),
      inputs: p.roofs ?? [],
      sites: p.floorOrder.map((floorId) => ({ floorId, sites: roofSites(p, floorId) })),
      materials: roofLines(p).map((l) => {
        const { name, unit } = bomRow(p, l, i18n.t);
        return { key: l.key, name, unit, qty: l.qty };
      }),
      issues,
    };
  },
  construction_check(p) {
    const walls = new Map<string, { floorId: Id; type: string; thicknessMm: number; ids: Id[] }>();
    for (const w of Object.values(p.walls)) {
      const key = `${w.floorId}/${wallKey(w)}`;
      const group = walls.get(key) ?? {
        ...{ floorId: w.floorId, type: w.type, thicknessMm: w.thicknessMm },
        ids: [],
      };
      group.ids.push(w.id);
      walls.set(key, group);
    }
    return {
      constructions: (p.constructions ?? []).map((c) => {
        const { u, missing } = constructionU(p, c);
        return {
          ...c,
          thicknessMm: constructionMm(c),
          u,
          missingLambda: missing,
          use: constructionUse(p, c.id),
        };
      }),
      outdatedWalls: outdatedWalls(p),
      targets: {
        walls: [...walls.values()],
        floors: p.floorOrder.map((id) => ({
          id,
          name: p.floors[id]!.name,
          floorMm: p.floors[id]!.conduitLayers?.floor.thicknessMm ?? 0,
          ceilingMm: p.floors[id]!.conduitLayers?.ceiling.thicknessMm ?? 0,
          ...p.floors[id]!.constructions,
        })),
        roofs: (p.roofs ?? []).map((r) => ({ id: r.id, name: r.name })),
      },
    };
  },
  stair_check(p) {
    return {
      stairs: (p.stairs ?? []).map((s) => {
        const x: Partial<StairTakeoff> = { ...stairTakeoff(p, s) };
        delete x.stair;
        delete x.steps;
        return { ...s, ...x };
      }),
      materials: stairLines(p).map((l) => {
        const { name, unit } = bomRow(p, l, i18n.t);
        return { key: l.key, name, unit, qty: l.qty };
      }),
    };
  },
  finish_check(p, _item, { view, kind, offset, limit }) {
    const { rooms, issues } = finishQuantities(p);
    if (view === 'scope') return { text: finishScopeText(p, kind, i18n.t) };
    if (view === 'materials')
      return page(
        finishMaterials(p).map((l) => {
          const cost = lineCost(p, l);
          const { key, qty, wastePct, packQty, buyQty } = cost;
          const { name, unit } = bomRow(p, l, i18n.t);
          return { key, name, unit, qty, wastePct, packQty, buyQty, packs: packsOf(cost) };
        }),
        { offset, limit },
      );
    return {
      ...page(
        rooms.map((r) => ({ ...r, finish: p.rooms[r.roomId]!.finish ?? null })),
        { offset, limit },
      ),
      issues,
    };
  },
  visual_check(p, _item, { view, at, date, time, poleMm, offset, limit }) {
    const { materials = [], surfaces = [], views = [], sunPairs = [] } = p.visual ?? {};
    if (view === 'materials') return { materials, surfaces };
    if (view === 'models')
      return {
        models: (p.visual?.models ?? []).map((m) => ({
          ...m,
          equipmentIds: modelUsers(p, m.id).map((e) => e.id),
        })),
      };
    if (view === 'views') return { views, sunPairs };
    if (view === 'sun') {
      const setup = sunSetup(p);
      const local = date && time ? absoluteTime({ date, time }, setup.timeZone) : null;
      const utcMs = at ? Date.parse(at) : local?.utcMs;
      if (utcMs === undefined) throw Error('Zadejte at, nebo date a time.');
      const sun = projectSun(p, utcMs);
      return {
        ...sun,
        utc: new Date(utcMs).toISOString(),
        note: at ? null : local!.note,
        poleMm,
        shadowMm: shadowLengthMm(poleMm, sun.elevationDeg),
      };
    }
    if (view === 'faces') {
      const products = new Map(surfaces.map((s) => [surfaceKey(s.target), s.product]));
      return page(
        finishQuantities(p).faces.map((f) => ({
          ...{ wallId: f.wallId, side: f.side, floorId: f.floorId, roomId: f.roomId },
          ...{ lengthMm: f.lengthMm, netM2: f.netM2, tileM2: f.tileM2 },
          product:
            products.get(surfaceKey({ kind: 'face', wallId: f.wallId, side: f.side })) ??
            (f.roomId
              ? (p.rooms[f.roomId]!.finish?.wallPaint ?? null)
              : (products.get('type:facade') ?? null)),
        })),
        { offset, limit },
      );
    }
    const { patches, ...scene } = visualScene(p);
    if (view === 'scene')
      return {
        ...scene,
        revision: sceneRevision(p),
        patches: patches.length,
        triangles: patches.reduce((s, x) => s + x.positions.length / 9, 0),
      };
    return page(
      patches.map((x) => ({
        ...{ key: x.key, type: x.type, sourceId: x.sourceId, floorId: x.floorId },
        ...{ target: x.target, from: x.look.from, materialId: x.look.material?.id ?? null },
        ...{ schematic: !!x.schematic, areaM2: patchAreaM2(x) },
      })),
      { offset, limit },
    );
  },
  equipment_check(p, itemOf, { view, floorId, offset, limit }) {
    const floor = (floorId as Id | undefined) ?? null;
    if (floor && !p.floors[floor]) throw Error('Neznámé podlaží ' + floor);
    if (view === 'issues')
      return page(
        equipmentIssues(p, floor, (d) => itemOf(d.catalogCode)?.category === 'socket'),
        { offset, limit },
      );
    return page(
      Object.values(p.equipment)
        .filter((e) => !floor || e.floorId === floor)
        .map((e) => ({
          ...e,
          roomId: equipmentRoomId(p, e),
          outline: equipmentOutline(p, e),
          shape: equipmentModel(p, e) ? 'model' : 'box',
        })),
      { offset, limit },
    );
  },
  drawing_set(p, _item, { view, sheet, through, note, offset, limit }) {
    if (view === 'section') {
      const cut = through ? sectionThrough(p, through as Id) : null;
      if (!cut) throw Error('K view section patří through = ID otvoru ve stěně.');
      return cut;
    }
    if (view === 'inputs') return p.drawings ?? emptyDrawingSet();
    if (view === 'schedule') return page(openingSchedule(p), { offset, limit });
    const set = drawSet(p, i18n.t);
    const listed = set.sheets.filter((s) => !sheet || s.number === sheet);
    if (sheet && !listed.length) throw Error(i18n.t('drawingSet.unknownSheet', { sheets: sheet }));
    if (view === 'hits')
      return page(
        listed.flatMap((s) => s.hits.map((h) => ({ sheet: s.number, ...h }))),
        { offset, limit },
      );
    if (view === 'issue')
      return {
        command: {
          type: 'drawing.issue',
          payload: {
            ...{ id: crypto.randomUUID(), date: new Date().toISOString().slice(0, 10), note },
            sheets: Object.fromEntries(set.sheets.map((s) => [s.number, s.fingerprint])),
          },
        },
      };
    return {
      ...page(
        listed.map(({ number, title, kind, width, height, views, state, fits, fingerprint }) => ({
          ...{ number, title, kind, widthMm: width, heightMm: height, state, fits, fingerprint },
          views: views.map((v) => ({ title: v.title, scale: v.scale })),
        })),
        { offset, limit },
      ),
      ...{ warnings: setWarnings(set, i18n.t), orphans: set.orphans, dropped: set.dropped },
    };
  },
  plot_check(p, _item, { view, state, at, offset, limit }) {
    const report = plotReport(p);
    if (view === 'inputs') return p.plot ?? emptyPlot();
    if (!report) return { plot: null };
    const { existing, designed, surface, ...rest } = report;
    if (view === 'terrain') {
      const mesh = { existing, designed, surface }[state];
      return {
        ...page(mesh, { offset, limit }),
        at: at ? { ...at, zMm: terrainAt(mesh, at) } : null,
      };
    }
    return {
      ...rest,
      triangles: {
        existing: existing.length,
        designed: designed.length,
        surface: surface.length,
      },
    };
  },
  heat_check(p, _item, { view, offset, limit }) {
    const loss = heatLoss(p);
    if (view === 'inputs')
      return {
        heat: p.heat ?? {},
        missing: loss.issues.flatMap((x) => (x.code === 'noU' ? [x.key] : [])),
        missingLambda: loss.issues.flatMap((x) =>
          x.code === 'noLambda' ? [{ key: x.key, materials: x.materials }] : [],
        ),
      };
    if (view === 'floor') return floorHeating(p, loss.rooms);
    if (view === 'radiators') return radiatorReport(p, loss.rooms);
    if (view === 'source') return heatSource(p, loss.rooms);
    if (view === 'proposal')
      return {
        commands: [
          ...proposeFloorHeating(p).map((payload) => ({ type: 'heat.setRoom', payload })),
          ...proposeRadiators(p, loss.rooms).map(({ id, radiator }) => {
            const { floorId, x, y, kind, name } = p.units[id]!;
            return saveUnit({ id, floorId, x, y, kind, name, radiator });
          }),
        ],
      };
    return { ...page(loss.rooms, { offset, limit }), issues: loss.issues };
  },
  masonry_order(p, _item, { cuts }) {
    const { orders, issues, rings } = masonryQuantities(p);
    return {
      rings,
      ringTotals: ringTotals(rings),
      orders: orders.map(({ shared, ...order }) => ({ ...order, ...(cuts ? { shared } : {}) })),
      issues,
    };
  },

  list_editor_commands: (_p, _item, { search, schemas }) =>
    editorCommands(search, schemas ?? !!search),
  read_project_section: (p, _item, args) => readSection(p, args),
  preview_light_group(p, itemOf, { deviceIds, split, wire }) {
    const group = split ? null : createUlidGenerator().next();
    if (new Set(deviceIds).size !== deviceIds.length) throw Error('Duplicitní ID pásku.');
    const plan = split || wire === false ? null : planStripLinks(p, itemOf, deviceIds as Id[]);
    if (plan?.error) throw Error(plan.error);
    return {
      operations: [
        ...deviceIds.map((id) => {
          const d = p.devices[id as Id];
          if (!d || itemOf(d.catalogCode)?.led?.role !== 'strip')
            throw Error('Neznámý LED pásek ' + id);
          return { action: 'update', entity: 'device', id, data: { lightGroupId: group } } as const;
        }),
        ...(plan?.links ?? []).map(
          (data) => ({ action: 'create', entity: 'connection', data }) as const,
        ),
      ],
    };
  },
  walk_check(p, _item, { view, from, points, open }) {
    const world = walkWorld(p);
    if (view === 'doors') return { view, doors: world.doors };
    if (view === 'cameras')
      return {
        view,
        cameras: (p.visual?.views ?? []).map((v) => {
          const inside = cameraInside(p, v.position);
          const feetMm = v.position.z - WALK.eyeMm;
          return {
            ...{ id: v.id, name: v.name, inside },
            safe: inside ? safeSpot(world, v.position, feetMm) : null,
          };
        }),
      };
    const unknown = open.find((id) => !world.doors.some((d) => d.id === id));
    if (unknown) throw Error('Neznámé dveře ' + unknown);
    const start = from ?? startSpot(p);
    if (!start) throw Error('V projektu není žádná podlaha.');
    const doors = new Set(open);
    const free = standsFree(world, start, doors);
    const result = free ? walkTo(world, start, points, doors) : null;
    return {
      ...{ view, start: { x: start.x, y: start.y, feetMm: start.feetMm }, startFree: free },
      ...(result ?? { reached: false, safe: safeSpot(world, start, start.feetMm, doors) }),
      ...(result && { floorId: floorUnder(p, result.end.feetMm) }),
      limits: WALK,
    };
  },
  presentation(p, _item, { view, index, svg, setting }) {
    const presentation = setting ?? p.visual?.presentation ?? DEFAULT_PRESENTATION;
    const clip = clipOf(p, presentation);
    if (!clip) throw Error(i18n.t('presentation.empty'));
    const { revision, width, height, fps, total, durationS, scenes } = clip;
    if (view === 'scenes')
      return { revision, width, height, fps, total, durationS, scenes, presentation };
    if (index >= total) throw Error(`Klip má snímky 0 až ${total - 1}.`);
    const f = clip.frame(index);
    return {
      ...{ revision, index, timeS: f.timeS, sceneId: f.sceneId, kind: f.kind },
      ...{ camera: frameCamera(f), utc: new Date(f.utcMs).toISOString(), lamps: f.lamps },
      ...{ grow: f.grow, house: f.house, built: f.built, title: f.title?.text ?? null },
      ...(svg && { svg: frameSvg(clip, f) }),
    };
  },
  build_timeline(p, _item, { at }, opts) {
    const schedule = !!p.siteStages;
    if (at && at.kind !== 'step' && !schedule)
      throw Error(
        'Termíny a stav etap nejsou k dispozici. Povol přístup k deníku, nebo použij pořadí kroků (step).',
      );
    const t = buildTimeline(p, routedFor(p, options(opts)).list);
    const now = at && buildView(t, at);
    const lost = new Map<string, { part: string; ids: string[] }>();
    for (const x of t.unassigned) {
      const row = lost.get(x.part) ?? { part: x.part, ids: [] };
      if (row.ids.length < 50) row.ids.push(x.sourceId);
      lost.set(x.part, row);
    }
    return {
      schedule,
      steps: t.rows.map((r) => ({
        ...r.step,
        ...(schedule && {
          ...{ state: r.state, from: r.from, to: r.to, stage: r.stage, diaryIds: r.diaryIds },
        }),
        ...{ amount: r.amount, byPart: r.parts },
      })),
      ...(now && { at, ...now, built: [...now.built] }),
      ...{ total: t.total, unassigned: [...lost.values()], conflicts: t.conflicts },
      moves: buildPlanOf(p).moves,
    };
  },
  hidden_lines(p, _item, { view, layer, branchOf, conflicts, offset, limit }, opts) {
    const cables = routedFor(p, options(opts)).list;
    const { parts, unsupported } = hiddenLines(p, cables, spaceCheck(p, cables).items);
    if (branchOf && !parts.some((x) => x.key === branchOf)) throw Error('Neznámý díl ' + branchOf);
    const branch = branchOf ? hiddenBranch(parts, branchOf) : null;
    const list = parts.filter(
      (x) =>
        (!layer || x.layer === layer) &&
        (!branch || branch.has(x.key)) &&
        (!conflicts || x.conflict),
    );
    if (view === 'parts') return { view, ...page(list, { offset, limit }) };
    return {
      view,
      layers: HIDDEN_LAYERS.flatMap((id) => {
        const own = list.filter((x) => x.layer === id);
        if (!own.length) return [];
        const lengthMm = own.reduce((n, x) => n + x.lengthMm, 0);
        const conflictIds = [...new Set(own.filter((x) => x.conflict).map((x) => x.sourceId))];
        return [{ layer: id, parts: own.length, lengthMm, conflictIds }];
      }),
      unsupported,
    };
  },
  simulate_lighting(
    p,
    itemOf,
    { roomId, planeMm, settings, reflections, daylight, sceneId, borderMm = 0, eyeMm = 1200 },
  ) {
    const room = p.rooms[roomId as Id];
    if (!room) throw Error('Neznámá místnost ' + roomId);
    const poly = resolveFloorRooms(p, room.floorId).rooms.find((r) => r.id === roomId)?.polygon;
    if (!poly?.length) throw Error('Chybí obrys místnosti ' + roomId);
    const plane = planeMm ?? Math.min(800, room.clearHeightMm - 1);
    if (plane >= room.clearHeightMm) throw Error('Rovina měření musí být pod stropem.');
    const scene = roomLighting(p, room.id, poly, plane, itemOf);
    const { lights, groups, outputs } = scene;
    const levels: Record<string, number> = {},
      mix: Record<string, number[]> = {};
    function set(target: Record<string, number>, key: string, value: number | undefined) {
      if (value === undefined) return;
      if (target[key] !== undefined && target[key] !== value)
        throw Error('Rozporné nastavení společného výstupu ' + key);
      target[key] = value;
    }
    const warm: Record<string, number> = {},
      cool: Record<string, number> = {};
    for (const s of settings ?? []) {
      const l = lights.find((l) => l.d.id === s.deviceId);
      if (!l) throw Error('Světlo není v místnosti ' + s.deviceId);
      const id = l.d.id,
        k = outputs.get(id) ?? id;
      set(levels, groups.get(id) ?? id, s.levelPct);
      if (!l.cct && (s.warmPct !== undefined || s.coolPct !== undefined))
        throw Error('Světlo není CCT ' + id);
      set(warm, k, s.warmPct);
      set(cool, k, s.coolPct);
      mix[k] = [warm[k] ?? 100, cool[k] ?? 100];
    }
    const saved = room.lightScenes ?? [];
    const evaluate = (s: (typeof saved)[number]) => {
      const set = sceneSettings(scene, s);
      return { levels: set.levels, mix: groupMix(scene, set.mix) };
    };
    if (sceneId) {
      const chosen = saved.find((s) => s.id === sceneId);
      if (!chosen) throw Error('Scéna v místnosti není ' + sceneId);
      if (settings?.length) throw Error('Zadejte sceneId, nebo settings.');
      const own = evaluate(chosen);
      Object.assign(levels, own.levels);
      for (const [k, v] of Object.entries(own.mix)) {
        mix[k] = v;
        warm[k] = v[0]!;
        cool[k] = v[1]!;
      }
    }
    const reflected = reflections ? roomReflections(scene, poly) : undefined;
    const result = lightingResult(scene, levels, mix, reflected);
    const { avg, samples, watts, output } = result;
    const quality = lightQuality(p, scene, poly, result, { borderMm, eyeMm });
    const scenes = saved.map((s) => {
      const own = evaluate(s);
      return {
        id: s.id,
        name: s.name,
        hoursPerYear: s.hoursPerYear,
        watts: lightingResult(scene, own.levels, own.mix).watts,
      };
    });
    if (!samples.length) throw Error('V místnosti nejsou měřicí body.');
    const day = daylight
      ? roomDaylight(p, scene, room.id, poly).filter((v): v is number => v !== null)
      : [];
    return {
      roomId,
      planeMm: plane,
      averageLux: avg,
      reflections: reflections === true,
      uniformity: quality.u0,
      ...(reflections ? { ugr: quality.glare } : {}),
      scenes,
      yearly: yearlyKwh(scenes.map((s) => ({ watts: s.watts, hours: s.hoursPerYear }))),
      assumptions: roomLight(p, room.id),
      gaps: lightGaps(
        p,
        room.id,
        poly,
        lights.map((l) => l.d),
        scene.room3d,
      ),
      ...(day.length
        ? {
            daylightFactorPct: {
              average: day.reduce((a, b) => a + b, 0) / day.length,
              min: Math.min(...day),
              max: Math.max(...day),
            },
          }
        : {}),
      stripCosts: scene.stripCosts,
      minLux: Math.min(...samples),
      maxLux: Math.max(...samples),
      watts,
      stripGroups: [...new Set(groups.values())].map((group) => ({
        group,
        ...stripFeeds(
          p,
          itemOf,
          [...groups.keys()].filter((id) => groups.get(id) === group),
        ),
      })),
      lights: lights.map((l) => {
        const id = l.d.id,
          channel = outputs.get(id) ?? id,
          group = groups.get(id) ?? id;
        return {
          deviceId: id,
          label: l.d.label,
          group,
          channel,
          levelPct: levels[group] ?? 100,
          cct: l.cct ? [warm[channel] ?? 100, cool[channel] ?? 100] : undefined,
          valid: l.valid,
          outside: l.outside,
          start: l.a,
          end: l.b,
          heightMm: l.z,
          lengthM: l.length,
          light: l.light,
          led: l.d.led,
          ...output.get(id),
        };
      }),
    };
  },
};
export function runFeature<K extends Feature>(
  name: K,
  p: Project,
  itemOf: ItemOf,
  args: unknown,
  opts?: RoutingOptions,
  library?: typeof DEFAULT_CATALOG_CZ.items,
) {
  const input = features[name].schema.parse(args) as z.infer<(typeof features)[K]['schema']>;
  return handlers[name](p, itemOf, input, opts, library);
}

export function readSection(
  p: Project,
  {
    section,
    id,
    offset = 0,
    limit = 25,
  }: {
    section?: string | undefined;
    id?: string | undefined;
    offset?: number | undefined;
    limit?: number | undefined;
  },
  sensitive = false,
) {
  const keys = Object.keys(p).filter((k) => sensitive === isPrivateField(k));
  if (!section) return keys;
  if (!keys.includes(section)) throw Error('Nedostupná sekce ' + section);
  const value = p[section as keyof Project];
  const rows: unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'object' && value
      ? Object.entries(value).map(([key, v]) => ({
          id: key,
          value: section === 'floors' ? { ...v, underlay: undefined } : v,
        }))
      : [value];
  const selected = id
    ? rows.filter((v) => v && typeof v === 'object' && 'id' in v && v.id === id)
    : rows;
  return { section, total: selected.length, offset, items: selected.slice(offset, offset + limit) };
}
