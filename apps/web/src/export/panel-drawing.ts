import type { Id, Project } from '@ed/core';
import {
  type CircuitRow,
  type PanelDrawing,
  type RoutingOptions,
  cableTable,
  circuitTable,
  panelDrawing,
} from '@ed/electrical';
import type { TFunction } from 'i18next';
import { downloadBytes } from '../file';

/** Výkres schématu rozvaděče s českými texty (klíče `panelDrawing.*`). */
export function drawingOf(
  p: Project,
  panelId: Id,
  rows: readonly CircuitRow[],
  t: TFunction,
  now = new Date(),
): PanelDrawing {
  return panelDrawing(p, panelId, rows, (k, params) => t(k, params ?? {}), {
    date: now.toLocaleDateString('cs-CZ'),
  });
}

export const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'rozvadec';

export function exportSchemaSvg(d: PanelDrawing, fileBase: string, title: string): void {
  // exportní modul (s pdf-lib) se načte až při exportu, ne s aplikací
  void import('@ed/io/vector').then(({ sheetsToSvg }) =>
    downloadBytes(
      new TextEncoder().encode(sheetsToSvg(d.sheets, title)),
      `${safe(fileBase)}.svg`,
      'image/svg+xml',
    ),
  );
}

let fontsCache: Promise<{ regular: Uint8Array; bold: Uint8Array }> | null = null;
/** Písmo Noto Sans (SIL OFL) pro PDF – načte se až při prvním exportu. */
export function loadFonts() {
  fontsCache ??= Promise.all([
    import('@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf?url'),
    import('@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf?url'),
  ]).then(async ([r, b]) => {
    const get = async (u: string) => new Uint8Array(await (await fetch(u)).arrayBuffer());
    return { regular: await get(r.default), bold: await get(b.default) };
  });
  return fontsCache;
}

export async function exportSchemaPdf(
  drawings: readonly PanelDrawing[],
  fileBase: string,
  title: string,
): Promise<void> {
  const [{ sheetsToPdf }, fonts] = await Promise.all([import('@ed/io/vector'), loadFonts()]);
  const bytes = await sheetsToPdf(
    drawings.flatMap((d) => d.sheets),
    fonts,
    { title, date: new Date() },
  );
  downloadBytes(bytes, `${safe(fileBase)}.pdf`, 'application/pdf');
}

/** Výkresy všech rozvaděčů projektu (Domů → Export), seřazené podle označení. */
export function allPanelDrawings(
  p: Project,
  opts: RoutingOptions,
  t: TFunction,
  only?: Id,
): PanelDrawing[] {
  const cables = cableTable(p, opts);
  const now = new Date();
  return Object.values(p.panels)
    .filter((panel) => !only || panel.id === only)
    .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }))
    .map((panel) =>
      drawingOf(
        p,
        panel.id,
        circuitTable(p, panel.id, {
          itemOf: opts.itemOf,
          voltageV: opts.profile.defaults.voltageV,
          cables: cables.rows,
        }),
        t,
        now,
      ),
    );
}
