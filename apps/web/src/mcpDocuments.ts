import { type Catalog, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { type Id, type Project, type ViewImage, type VisualView, viewImageSchema } from '@ed/core';
import {
  type FloorDrawing,
  type RoutingOptions,
  circuitLabels,
  circuitTable,
  floorDrawingDxf,
  floorDrawingFits,
  panelWiring,
} from '@ed/electrical';
import { writeDxf } from '@ed/io';
import type { VectorSheet } from '@ed/io/vector';
import type { z } from 'zod';
import { XLSX_MIME } from './file';
import { routedFor, tableFor } from './editor/routing';
import { allPanelDocs } from './export/panel-docs';
import { allPanelDrawings, loadFonts, safe } from './export/panel-drawing';
import { patchListOf, rackSheets } from './export/rack-docs';
import i18n from './i18n';
import type { features } from './mcpFeatures';
import { useProjectStore } from './store';

/** Dokumenty přes MCP. Listy skládají stejné funkce jako tlačítka exportu v aplikaci. */
type Input = z.infer<(typeof features)['export_document']['schema']>;
const { t } = i18n;
const MIME = {
  pdf: 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
  dxf: 'application/dxf',
  ifc: 'application/x-step',
  glb: 'model/gltf-binary',
  xlsx: XLSX_MIME,
  zip: 'application/zip',
} as const;
type Format = keyof typeof MIME;

interface Stored extends Listed {
  documentId: string;
  projectId: Id;
  fileName: string;
  format: Format;
  bytes: Uint8Array;
}
interface Listed {
  /** Jen sada výkresů: čísla listů v souboru a co v něm chybí. */
  sheetNumbers?: string[];
  omitted?: string[];
  /** Jen kvalitní obrázek: kamera, čas, expozice, jakost a revize. */
  image?: Record<string, unknown>;
}
/** Část dokumentu v jedné odpovědi. S kódováním base64 se vejde pod limit zprávy. */
export const PART_BYTES = 690_000;
/** Poslední dokumenty, aby další části patřily ke stejné verzi výkresu. */
let recent: Stored[] = [];

interface Content extends Listed {
  title: string;
  sheets?: readonly VectorSheet[];
  bytes?: Uint8Array;
}

const known = <T>(map: Record<Id, T>, id: string, what: string): T => {
  if (!Object.hasOwn(map, id)) throw Error(what + ' ' + id);
  return map[id as Id]!;
};

/** Který upřesňující parametr a formát k dokumentu patří. */
const RULES: Record<
  NonNullable<Input['document']>,
  { formats: readonly Format[]; allows: readonly (keyof Input)[] }
> = {
  floor: { formats: ['pdf', 'svg', 'dxf'], allows: ['floorId', 'scale', 'paper', 'trade'] },
  building: {
    formats: ['ifc', 'glb', 'zip'],
    allows: ['layers', 'furniture', 'surroundings', 'lights', 'utc', 'anonymous'],
  },
  image: { formats: ['png'], allows: ['viewId', 'image', 'utc', 'lights'] },
  panelSchema: { formats: ['pdf', 'svg'], allows: ['panelId'] },
  panelDocs: { formats: ['pdf', 'svg'], allows: ['panelId'] },
  panelModel: { formats: ['glb'], allows: ['panelId'] },
  rackDocs: { formats: ['pdf', 'svg'], allows: ['rackId'] },
  walls: { formats: ['pdf', 'svg'], allows: ['roomId', 'wallId', 'side'] },
  complete: { formats: ['pdf', 'svg'], allows: ['scale', 'paper'] },
  drawings: {
    formats: ['pdf', 'svg', 'dxf'],
    allows: ['sheets', 'trades', 'mono', 'anonymous'],
  },
  foundationOrder: { formats: ['xlsx'], allows: ['stage', 'prices'] },
  foundationSheets: {
    formats: ['pdf', 'svg'],
    allows: ['stage', 'paper', 'landscape', 'foundationPart'],
  },
};

/** V prohlížeči počítají vlákna na pozadí, bez nich jen malý obrázek v jednom kroku. */
async function makeImage(
  p: Project,
  view: VisualView,
  image: ViewImage,
  opts: RoutingOptions,
  catalog: Catalog,
  assets: Record<string, Uint8Array>,
) {
  if (typeof Worker !== 'undefined') {
    const { startImage } = await import('./compute/image-job');
    const { name } = view;
    const done = await startImage({ project: p, name, view, image, items: catalog.items, assets })
      .result;
    return done!;
  }
  if (image.width * image.height * image.samples > 5_000_000)
    throw Error('Bez vláken na pozadí jde spočítat nejvýš 5 milionů paprsků. Zmenšete obrázek.');
  const { renderImage } = await import('./export/quality-image');
  const input = { asset: (id: string) => assets[id] ?? null, itemOf: opts.itemOf, cables: [] };
  return renderImage(p, view.name, view, image, input, t, async () => null);
}

async function content(
  p: Project,
  input: Input,
  opts: RoutingOptions,
  catalog: Catalog,
): Promise<Content> {
  const { document, format, floorId, panelId, roomId, wallId, side } = input;
  const byCode = { get: (code: string) => opts.itemOf(code) ?? undefined };
  if (input.paper === 'A4' && document !== 'foundationSheets')
    throw Error('Formát A4 mají jen montážní listy základů.');
  const preferred = {
    scale: input.scale ?? 50,
    format: input.paper === 'A2' ? 'A2' : 'A3',
    trade: input.trade,
  } as const;
  const floors = async (): Promise<FloorDrawing[]> => {
    const { allFloorDrawings, fittingOptions, floorDrawingOf, deviceLabels } =
      await import('./export/floor-drawing');
    const labels = deviceLabels(
      input.trade,
      circuitLabels(p, (id) => opts.itemOf(p.devices[id]?.catalogCode ?? '')?.category ?? null),
      () => tableFor(p, opts).rows,
    );
    if (!floorId) {
      const all = allFloorDrawings(p, preferred, byCode, labels, t);
      if (!all.length && p.floorOrder.length) throw Error(t('floorDrawing.tradeEmpty'));
      return all;
    }
    known(p.floors, floorId, 'Neznámé podlaží');
    const id = floorId as Id;
    // výslovně zadané měřítko nebo formát se nemění potichu
    if ((input.scale || input.paper) && !floorDrawingFits(p, id, preferred))
      throw Error('Podlaží se do zadaného měřítka a formátu nevejde.');
    return [floorDrawingOf(p, id, fittingOptions(p, id, preferred), byCode, labels, t)];
  };
  const racks = (rackId?: Id) =>
    rackSheets(p, patchListOf(p, tableFor(p, opts).rows, byCode, rackId), t);
  const requirePanels = () => {
    if (panelId) known(p.panels, panelId, 'Neznámý rozvaděč');
    else if (!Object.keys(p.panels).length) throw Error(t('panelDrawing.noPanels'));
  };
  const panel = panelId as Id | undefined;
  const suffix = panel && p.panels[panel] ? ' ' + p.panels[panel].label : '';

  switch (document) {
    case 'floor': {
      const drawings = await floors();
      const title = floorId
        ? t('floorDrawing.fileName', { floor: p.floors[floorId as Id]!.name })
        : t('floorDrawing.allFileName');
      if (format === 'dxf') {
        if (drawings.length !== 1) throw Error('DXF vyžaduje floorId.');
        return { title, bytes: new TextEncoder().encode(writeDxf(floorDrawingDxf(drawings[0]!))) };
      }
      return { title, sheets: drawings.map((d) => d.sheet) };
    }
    case 'building': {
      if (!p.floorOrder.length) throw Error('Projekt nemá podlaží.');
      const { houseHandover } = await import('./export/house-model');
      const { layers, furniture, surroundings, lights, anonymous, utc } = input;
      const { assets } = useProjectStore.getState();
      const { title, bytes, omitted } = houseHandover(
        p,
        {
          ...{ format: format === 'zip' ? 'blender' : (format as 'ifc' | 'glb') },
          ...{ layers, furniture, surroundings, lights, anonymous },
          utcMs: utc ? Date.parse(utc) : undefined,
        },
        {
          asset: (id) => assets[id] ?? null,
          itemOf: opts.itemOf,
          cables: layers?.length ? routedFor(p, opts).list : [],
        },
        t,
      );
      return { title, bytes, omitted };
    }
    case 'image': {
      const view = p.visual?.views?.find((v) => v.id === input.viewId);
      if (!view) throw Error('Obrázek vyžaduje viewId uloženého pohledu (view_building views).');
      const { imageSettings } = await import('./export/quality-image');
      const at = input.utc ?? view.image?.at ?? new Date().toISOString();
      const base = view.image ?? imageSettings('draft', at);
      const { assets } = useProjectStore.getState();
      const lights = input.lights ?? base.lights;
      const image = viewImageSchema.parse({ ...base, ...input.image, at, lights });
      const made = await makeImage(p, view, image, opts, catalog, assets);
      const { odlisnosti, ...meta } = made.meta;
      return {
        title: `${p.name}-${view.name}`,
        bytes: made.png,
        omitted: [...odlisnosti],
        image: meta,
      };
    }
    case 'panelSchema': {
      requirePanels();
      return {
        title: t('panelDrawing.allFileName') + suffix,
        sheets: allPanelDrawings(p, opts, t, panel).flatMap((d) => d.sheets),
      };
    }
    case 'panelDocs': {
      requirePanels();
      return { title: t('panelDocs.fileName') + suffix, sheets: allPanelDocs(p, opts, t, panel) };
    }
    case 'panelModel': {
      if (!panel) throw Error('Model vyžaduje panelId.');
      requirePanels();
      const { panelGlb } = await import('./export/panel-glb');
      const rows = circuitTable(p, panel, {
        itemOf: opts.itemOf,
        voltageV: opts.profile.defaults.voltageV,
        cables: tableFor(p, opts).rows,
      });
      return {
        title: t('panel3d.fileName', { label: p.panels[panel]!.label }),
        bytes: await panelGlb(p, panel, panelWiring(p, panel, rows)),
      };
    }
    case 'rackDocs': {
      const { rackId } = input;
      if (rackId) known(p.racks, rackId, 'Neznámý rack');
      return { title: t('rackDocs.fileName'), sheets: racks(rackId as Id | undefined) };
    }
    case 'walls': {
      if (!!roomId === !!wallId) throw Error('Zadej roomId, nebo wallId a side.');
      const { roomSheets, wallSheets } = await import('./export/wall-pdf');
      const ctx = { project: p, t, byCode, list: routedFor(p, opts).list };
      if (roomId) {
        if (side) throw Error('side patří k wallId.');
        const result = roomSheets(ctx, known(p.rooms, roomId, 'Neznámá místnost'));
        if (!result) throw Error(t('wallPdf.empty'));
        return result;
      }
      if (!side) throw Error('K wallId zadej side.');
      return wallSheets({ ...ctx, wall: known(p.walls, wallId!, 'Neznámá stěna'), side });
    }
    case 'complete': {
      const { buildingDossier } = await import('./export/dossier');
      return {
        title: t('mcp.document.complete', { name: p.name }),
        sheets: buildingDossier(p, opts, catalog, preferred, t),
      };
    }
    case 'drawings': {
      const { exportDrawingSet } = await import('./export/drawing-set');
      const { portLabels } = await import('./export/floor-drawing');
      const { sheets: only, trades, mono, anonymous } = input;
      const ports = trades?.some((x) => x === 'lowVoltage' || x === 'all')
        ? portLabels(tableFor(p, opts).rows)
        : new Map<Id, string>();
      const wanted = { format: format as 'pdf', sheets: only, trades, mono, anonymous };
      const { title, bytes, sheets, omitted } = await exportDrawingSet(
        ...([p, wanted, opts.itemOf, ports, t] as const),
      );
      return { title, bytes, sheetNumbers: sheets, omitted };
    }
    case 'foundationOrder': {
      const { foundationFileName, foundationWorkbook } = await import('./export/foundation-xlsx');
      const { stage = null, prices = false } = input;
      return {
        title: foundationFileName(p, t('foundation.sheet.fileName'), t),
        bytes: foundationWorkbook(p, { stage, prices }, t),
      };
    }
    case 'foundationSheets': {
      const { foundationAssembly } = await import('./export/foundation-sheets');
      const { stage = null, landscape = false, foundationPart, paper = 'A4' } = input;
      if (paper === 'A2') throw Error('Montážní listy mají formát A4 nebo A3.');
      const groups = foundationPart ? [foundationPart] : null;
      return foundationAssembly(p, { stage, landscape, paper, groups }, t);
    }
    default:
      throw Error('Zadej document, nebo documentId a part.');
  }
}

async function create(
  p: Project,
  input: Input,
  opts: RoutingOptions,
  catalog: Catalog,
): Promise<Stored> {
  const rule = input.document && RULES[input.document];
  const format = input.format ?? rule?.formats[0] ?? 'pdf';
  if (rule) {
    if (!rule.formats.includes(format))
      throw Error('Formát ' + format + ' tento dokument nemá. Možné: ' + rule.formats.join(', '));
    const extra = (
      [
        'floorId',
        'panelId',
        'roomId',
        'wallId',
        'side',
        'scale',
        'paper',
        'rackId',
        'trade',
        'stage',
        'prices',
        'landscape',
        'foundationPart',
        'sheets',
        'trades',
        'mono',
        'anonymous',
        'layers',
        'furniture',
        'surroundings',
        'lights',
        'utc',
        'viewId',
        'image',
      ] as const
    )
      .filter((k) => input[k] !== undefined)
      .find((k) => !rule.allows.includes(k));
    if (extra) throw Error('Parametr ' + extra + ' k dokumentu ' + input.document + ' nepatří.');
  }
  const {
    title,
    sheets,
    bytes: ready,
    sheetNumbers,
    omitted,
    image,
  } = await content(p, { ...input, format }, opts, catalog);
  let bytes = ready;
  if (!bytes) {
    if (!sheets?.length) throw Error('Dokument nemá žádný list.');
    const { sheetsToPdf, sheetsToSvg } = await import('@ed/io/vector');
    if (format === 'svg') bytes = new TextEncoder().encode(sheetsToSvg(sheets, title));
    else {
      bytes = await sheetsToPdf(sheets, await loadFonts(), { title, date: new Date() });
    }
  }
  const stored = {
    documentId: crypto.randomUUID(),
    projectId: p.id,
    fileName: safe(title) + '.' + format,
    format,
    bytes,
    ...(sheetNumbers && { sheetNumbers }),
    ...(omitted && { omitted }),
    ...(image && { image }),
  };
  recent = [stored, ...recent].slice(0, 3);
  return stored;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

/** Obsah odpovědi MCP: popis a soubor, větší po částech. */
export async function exportDocument(
  p: Project,
  input: Input,
  opts: RoutingOptions,
  partBytes = PART_BYTES,
  catalog: Catalog = DEFAULT_CATALOG_CZ,
) {
  const { documentId, part = 1, ...rest } = input;
  if (documentId && Object.values(rest).some((v) => v !== undefined))
    throw Error('K documentId patří jen part.');
  if (!documentId && part !== 1) throw Error('Další část vyžaduje documentId.');
  const doc = documentId
    ? recent.find((d) => d.documentId === documentId && d.projectId === p.id)
    : await create(p, input, opts, catalog);
  if (!doc) throw Error('Dokument už není k dispozici. Vytvoř ho znovu.');
  const parts = Math.max(1, Math.ceil(doc.bytes.length / partBytes));
  if (part > parts) throw Error('Dokument má jen ' + parts + ' části.');
  const mimeType = MIME[doc.format];
  const uri = 'elektrodesign://document/' + doc.documentId + '/' + encodeURIComponent(doc.fileName);
  const chunk = doc.bytes.subarray((part - 1) * partBytes, part * partBytes);
  // text se uvozovkami v JSON prodlouží, větší proto jde také jako base64
  const plain =
    (doc.format === 'svg' || doc.format === 'dxf' || doc.format === 'ifc') &&
    parts === 1 &&
    doc.bytes.length < 500_000;
  return [
    {
      type: 'text',
      text: JSON.stringify({
        documentId: doc.documentId,
        fileName: doc.fileName,
        mimeType,
        bytes: doc.bytes.length,
        part,
        parts,
        ...(doc.sheetNumbers && { sheets: doc.sheetNumbers }),
        ...(doc.omitted && { omitted: doc.omitted }),
        ...(doc.image && { image: doc.image }),
      }),
    },
    {
      type: 'resource',
      resource: {
        uri: parts > 1 ? uri + '?part=' + part : uri,
        // část souboru sama o sobě není platný dokument
        mimeType: parts > 1 ? 'application/octet-stream' : mimeType,
        ...(plain ? { text: new TextDecoder().decode(doc.bytes) } : { blob: base64(chunk) }),
      },
    },
  ];
}
