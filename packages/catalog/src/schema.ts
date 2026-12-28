import { PANEL_DEVICE_KINDS, ACTUATOR_CHANNEL_TYPES } from '../../core/src/product-kinds';
import { z } from 'zod';

/** Pásma Wi-Fi v GHz. */
export const WIFI_BAND_NAMES = ['2.4', '5', '6'] as const;
export type WifiBand = (typeof WIFI_BAND_NAMES)[number];

/**
 * Kategorie prvků (SPEC Modul 2, tabulka kategorií). Kategorie řídí výchozí výšku z nastavení
 * projektu, značku a později přiřazení do obvodu (M3).
 */
export const CATALOG_CATEGORIES = [
  'socket',
  'socket400',
  'fixedOutlet',
  'switch',
  'knxPushbutton',
  'luminaire',
  'blind',
  'windowContact',
  'knxSensor',
  // KNX modul do krabice: tlačítkové rozhraní, aktor, hlavice, převodník
  'knxModule',
  'panel',
  'other',
  // slaboproud (v2 S1)
  'dataOutlet',
  'tvOutlet',
  'wifiAp',
  'camera',
  'ezsDetector',
  'ezsContact',
  'ezsKeypad',
  'ezsSiren',
  // ústředna a expandér EZS
  'alarmPanel',
  'rack',
  // přístupový systém: řídicí jednotka, čtečka, interkom, zvonek
  'access',
] as const;
export type CatalogCategory = (typeof CATALOG_CATEGORIES)[number];

/** Co čidlo EZS hlídá. */
export const ALARM_SENSORS = [
  'contact',
  'motion',
  'combined',
  'glass',
  'smoke',
  'co',
  'flood',
] as const;
export type AlarmSensor = (typeof ALARM_SENSORS)[number];

export const MOUNTINGS = ['wall', 'ceiling', 'floor', 'din'] as const;
export type Mounting = (typeof MOUNTINGS)[number];

/** Druh obvodu, který prvek požaduje (SPEC Doménový model: Circuit.druh). */
export const CIRCUIT_KINDS = ['socket', 'lighting', 'fixed', 'blind', 'threePhase'] as const;
export type CircuitKind = (typeof CIRCUIT_KINDS)[number];

/** `elv` = stejnosměrné malé napětí 5–24 V za LED zdrojem nebo LED aktorem. */
export const PORT_TYPES = ['power', 'knx', 'signal', 'data', 'coax', 'alarm', 'elv'] as const;

/** Úloha prvku v LED osvětlení: vývod 230 V, pásek, zdroj, ovladač (mezi zdrojem a páskem). */
export const LED_ROLES = ['outlet', 'strip', 'supply', 'controller'] as const;

const sourceUrl = z
  .string()
  .regex(/^https:\/\/[^\s]+$/i)
  .max(2048)
  .nullable()
  .optional();
const nullableNumber = z.number().nullable();

/** Přípojné místo prvku (obecný pojem jádra: prvek s přípojnými místy). */
export const portSchema = z.object({
  type: z.enum(PORT_TYPES),
  /** Počet žil; null = neuvedeno. */
  cores: z.number().int().positive().nullable(),
  /** Povolené typy kabelů (např. CYKY-J 3×2,5); prázdné = libovolný. */
  cableTypes: z.array(z.string()),
});
export type Port = z.infer<typeof portSchema>;

/**
 * Katalogová položka (SPEC Modul 2, Atributy katalogové položky). Hodnoty, které katalog nezná
 * (objednací kód, cena, příkon, odběr KNX), jsou null – nic se nevymýšlí (M2 Q2).
 */
export const catalogItemSchema = z.object({
  code: z.string().min(1),
  sourceUrl,
  unit: z.enum(['ks', 'm']).optional(),
  category: z.enum(CATALOG_CATEGORIES),
  /** Výrobce; výchozí katalog má jen obecné typy prvků bez výrobce (null). */
  manufacturer: z.string().min(1).nullable().default(null),
  series: z.string().nullable().default(null),
  name: z.string().min(1),
  orderCode: z.string().nullable().default(null),
  priceCzk: nullableNumber.default(null),
  stripProfile: z
    .object({
      watts: z.number().positive(),
      lumens: z.number().positive(),
      cool: z.object({ watts: z.number().positive(), lumens: z.number().positive() }).optional(),
    })
    .optional(),
  /** Id 2D značky (česká výkresová praxe, viz DeviceLayer); null = značka podle kategorie. */
  symbol: z.string().nullable().default(null),
  mounting: z.enum(MOUNTINGS),
  /** Výška osy nad podlahou, mm; null = výchozí výška kategorie z nastavení projektu. */
  defaultHeightMm: nullableNumber.default(null),
  /** Kolik míst rámečku prvek zabere. */
  frameSlots: z.number().int().positive().default(1),
  /** Typ krabice; null = podle nastavení projektu. */
  boxType: z.string().nullable().default(null),
  electrical: z
    .object({
      powerW: nullableNumber,
      phases: z.union([z.literal(1), z.literal(3)]).nullable(),
      circuitKind: z.enum(CIRCUIT_KINDS).nullable(),
      ownCircuit: z.boolean().nullable(),
      rcdRequired: z.boolean().nullable(),
    })
    .nullable()
    .default(null),
  knx: z
    .object({
      busCurrentMa: nullableNumber,
      channels: z.number().int().positive().nullable(),
      /** Typ zařízení TP1-64 / TP1-256 (kontrola počtu v linii); null = neuvedeno. */
      tp1: z.enum(['64', '256']).nullable().default(null),
    })
    .nullable()
    .default(null),
  /** Slaboproud (v2 S1): porty, odběr PoE, sběrnice EZS; neznámé = null. */
  lowVoltage: z
    .object({
      dataPorts: z.number().int().nonnegative().nullable(),
      coaxPorts: z.number().int().nonnegative().nullable(),
      /** Odběr z PoE, W (kamera, AP). */
      poeW: nullableNumber,
      /** Rychlost síťového portu prvku, Mb/s. */
      speedMbps: z.int().positive().nullable().optional(),
      /** Rádio AP po pásmech: výkon vysílače a zisk antény všesměrového AP podle listu výrobce. */
      wifi: z
        .partialRecord(
          z.enum(WIFI_BAND_NAMES),
          z.object({ txDbm: z.number(), gainDbi: z.number() }),
        )
        .optional(),
      /** Prvek EZS na sběrnici ústředny (true) nebo na smyčce / vstupu (false). */
      ezsBus: z.boolean().nullable(),
      /** Vlastnosti prvku EZS podle listu výrobce. */
      alarm: z
        .object({
          sensor: z.enum(ALARM_SENSORS).optional(),
          /** Bezdrátový prvek: kabel k ústředně nemá. */
          wireless: z.boolean().optional(),
          /** Ústředna, nebo její expandér. */
          unit: z.enum(['panel', 'expander']).optional(),
          /** Počet drátových vstupů ústředny nebo expandéru. */
          inputs: z.int().nonnegative().optional(),
          standbyMa: z.number().nonnegative().optional(),
          alarmMa: z.number().nonnegative().optional(),
        })
        .optional(),
    })
    .nullable()
    .default(null),
  /** LED osvětlení: pásky, zdroje a ovladače. */
  led: z
    .object({
      role: z.enum(LED_ROLES),
      /** Napětí pásku nebo výstupu zdroje, V; null = podle zdroje (ovladač). */
      voltageV: z.number().positive().nullable(),
      /** Barevné kanály: 1 jednobarevný, 2 CCT, 3 RGB, 4 RGBW, 5 RGB+CCT; digitální null. */
      channels: z.number().int().positive().nullable(),
      /** Adresovatelný pásek řízený daty. */
      digital: z.boolean().default(false),
    })
    .nullable()
    .default(null),
  ports: z.array(portSchema).default([]),
  /** Výchozí kabel (editovatelný), např. CYKY-J 3×2,5. */
  defaultCable: z.string().nullable().default(null),
  datasheetUrl: z.string().nullable().default(null),
});

export type CatalogItem = z.infer<typeof catalogItemSchema>;
export type CatalogItemInput = z.input<typeof catalogItemSchema>;

/** Řada koncových prvků: rozteč rámečku (M2 Q6). */
export const seriesSchema = z.object({
  manufacturer: z.string().min(1),
  name: z.string().min(1),
  /** Rozteč středů ve vícenásobném rámečku, mm. */
  framePitchMm: z.number().positive(),
  /** Nejvíc míst v rámečku. */
  maxFrameSlots: z.number().int().positive(),
});
export type Series = z.infer<typeof seriesSchema>;

/** Katalog trhu: soubor JSON (SPEC: katalog je data, ne kód). */
export const catalogSchema = z
  .object({
    market: z.string().min(2),
    version: z.string().min(1),
    series: z.array(seriesSchema),
    items: z.array(catalogItemSchema),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    c.items.forEach((item, i) => {
      if (seen.has(item.code)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', i, 'code'],
          message: `Kód ${item.code} je v katalogu dvakrát.`,
        });
      }
      seen.add(item.code);
    });
  });
export type Catalog = z.infer<typeof catalogSchema>;

/** Rozteč rámečku pro položku: z její řady, jinak běžných 71 mm (M2 Q6). */
export const DEFAULT_FRAME_PITCH_MM = 71;
export function framePitchMm(catalog: Pick<Catalog, 'series'>, item: CatalogItem): number {
  const s = catalog.series.find(
    (x) => x.manufacturer === item.manufacturer && x.name === item.series,
  );
  return s?.framePitchMm ?? DEFAULT_FRAME_PITCH_MM;
}

// Additional project catalogs use the same snapshot and undo history as electrical products.
const productCode = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,79}$/);
const title = z.string().trim().min(1).max(180);
const link = z
  .string()
  .regex(/^https:\/\/[^\s]+$/i)
  .max(2048);
export const rackKind = z.enum([
  'patchPanel',
  'switch',
  'router',
  'shelf',
  'pdu',
  'tvSplitter',
  'nvr',
  'ups',
  'rps',
]);
const common = {
  code: productCode,
  manufacturer: title.nullable().optional(),
  orderCode: title.nullable().optional(),
  priceCzk: z.number().nonnegative().nullable().optional(),
  sourceUrl,
  datasheetUrl: link.nullable().optional(),
  unit: z.literal('ks').optional(),
};
const positiveValue = z.number().positive().nullable().optional();
/** Údaje z technického listu, které se do přístroje v projektu nekopírují. Chybí = list je neuvádí. */
export const dinTechnical = z.strictObject({
  widthMm: positiveValue,
  heightMm: positiveValue,
  depthMm: positiveValue,
  /** Ztrátový výkon celého přístroje při jmenovitém proudu, W. */
  powerLossW: z.number().nonnegative().nullable().optional(),
  /** Zdroj: účinnost při plném zatížení, %. */
  efficiencyPct: z.number().positive().max(100).nullable().optional(),
  /** Svorka: jmenovitý průřez, mm². */
  crossSectionMm2: positiveValue,
  /** Svorka: počet pater. */
  levels: z.int().positive().nullable().optional(),
});
/** Příslušenství rozvaděče: všechno, co není samostatný přístroj na liště. */
export const PANEL_ACCESSORY_KINDS = [
  'comb',
  'block',
  'terminal',
  'endClamp',
  'partition',
  'blank',
  'cover',
  'duct',
  'ferrule',
] as const;
export type PanelAccessoryKind = (typeof PANEL_ACCESSORY_KINDS)[number];
export const extraProduct = z
  .discriminatedUnion('catalog', [
    seriesSchema.extend({ ...common, manufacturer: title, catalog: z.literal('series') }).strict(),
    z.strictObject({
      ...common,
      catalog: z.literal('din'),
      name: title,
      kind: z.enum(PANEL_DEVICE_KINDS),
      parameters: z.strictObject({
        modules: z.number().positive().multipleOf(0.5).nullable().optional(),
        poles: z.int().positive().nullable().optional(),
        ratedCurrentA: positiveValue,
        breakingKa: positiveValue,
        characteristic: title.nullable().optional(),
        residualMa: positiveValue,
        rcdType: title.nullable().optional(),
        channels: z.int().positive().nullable().optional(),
        channelType: z.enum(ACTUATOR_CHANNEL_TYPES).nullable().optional(),
        busCurrentMa: positiveValue,
        dcPowerW: positiveValue,
        dcVoltageV: positiveValue,
        channelMaxA: positiveValue,
        inputMaxA: positiveValue,
      }),
      technical: dinTechnical.optional(),
    }),
    z.strictObject({
      ...common,
      catalog: z.literal('accessory'),
      name: title,
      kind: z.enum(PANEL_ACCESSORY_KINDS),
      /** Nejmenší prodejní balení podle výrobce, ks. */
      packQty: z.int().positive().nullable().optional(),
      technical: dinTechnical
        .omit({ efficiencyPct: true })
        .extend({
          lengthMm: positiveValue,
          /** Hřeben a záslepka: šířka v modulech. */
          modules: positiveValue,
          poles: z.int().positive().nullable().optional(),
          ratedCurrentA: positiveValue,
        })
        .optional(),
    }),
    z.strictObject({
      ...common,
      catalog: z.literal('cable'),
      unit: z.literal('m').optional(),
      type: z.enum(['data', 'coax']),
      name: title,
    }),
    z.strictObject({
      ...common,
      catalog: z.literal('block'),
      name: title,
      length: z.number().positive(),
      height: z.number().positive(),
      depth: z.number().positive(),
      url: link.optional(),
    }),
    z.strictObject({
      ...common,
      catalog: z.literal('rack'),
      name: title.optional(),
      manufacturer: title,
      kind: rackKind,
      heightU: z.int().positive().max(100),
      ports: z.int().min(0).max(512),
      poeBudgetW: z.number().nonnegative().nullable().default(null),
      depthMm: z.number().positive().nullable().optional(),
      /** Nejvyšší vlastní příkon bez výkonu odevzdaného přes PoE, W. */
      powerW: z.number().nonnegative().nullable().optional(),
      desktop: z.boolean().optional(),
      driveBays: z.int().positive().max(100).optional(),
      /** UPS: výkon a doby zálohy podle výrobce. */
      ups: z
        .strictObject({
          maxW: z.number().positive(),
          runtimes: z
            .array(z.strictObject({ loadW: z.number().positive(), minutes: z.number().positive() }))
            .max(50),
        })
        .optional(),
      portSettings: z
        .array(
          z.strictObject({
            port: z.int().positive(),
            poe: z.boolean(),
            sfp: z.boolean(),
            speedMbps: z.int().positive().nullable(),
            poeW: z.number().positive().nullable().optional(),
          }),
        )
        .max(512)
        .default([]),
    }),
  ])
  .superRefine((item, ctx) => {
    if (item.catalog !== 'rack') return;
    const bad = (message: string) =>
      ctx.addIssue({ code: 'custom', message: item.code + ' · ' + message });
    if (
      !['switch', 'router', 'nvr'].includes(item.kind) &&
      (item.portSettings.length || item.poeBudgetW !== null)
    )
      bad('PoE a nastavení portů patří switchi, routeru nebo záznamníku.');
    if (
      item.kind !== 'switch' &&
      item.portSettings.length &&
      item.portSettings.length !== item.ports
    )
      bad('Definujte každý port jednou v pořadí od 1, nebo žádný.');
    if ((item.kind === 'ups') !== !!item.ups) bad('Výkon a dobu zálohy zadejte právě u UPS.');
    if (item.driveBays && item.kind !== 'nvr') bad('Pozice disků patří záznamníku.');
    if (item.kind === 'switch' && (!item.ports || item.portSettings.length !== item.ports))
      bad('Definujte každý port switche jednou v pořadí od 1.');
    item.portSettings.forEach((v, i) => {
      if (v.port !== i + 1 || (v.sfp && v.poe))
        bad('Neplatné číslo portu nebo PoE na SFP, pozice ' + (i + 1));
    });
  });
export function extraProducts(p: { catalogItems: readonly { code: string }[] }) {
  return p.catalogItems.flatMap((v) => {
    if (!('catalog' in v)) return [];
    const result = extraProduct.safeParse(v);
    return result.success ? [result.data] : [];
  });
}
export const newProduct = z.union([
  extraProduct,
  catalogItemSchema
    .extend({
      code: productCode,
      name: title,
      datasheetUrl: link.nullable().default(null),
      priceCzk: z.number().nonnegative().nullable().default(null),
    })
    .strict()
    .superRefine((item, ctx) => {
      if (item.unit && item.unit !== (item.led?.role === 'strip' ? 'm' : 'ks'))
        ctx.addIssue({
          code: 'custom',
          message: 'Pásek se oceňuje za metr, ostatní prvky za kus.',
        });
    }),
]);
