import { newProduct, rackKind } from '../../../packages/catalog/src/schema';
import { z } from 'zod';
import { BOM_GROUPS } from '../../../packages/electrical/src/bom-groups';
const channel = z.strictObject({ watts: z.number().positive(), lumens: z.number().positive() });
export const stripInput = z.strictObject({
  name: z.string().trim().min(1).max(180),
  voltage: z.union([z.literal(12), z.literal(24)]),
  priceCzk: z.number().nonnegative().nullable(),
  url: z
    .string()
    .regex(/^https:\/\/[^\s]+$/i)
    .max(2048)
    .optional(),
  profile: channel.extend({ cool: channel.optional() }),
});
const pct = z.number().min(0).max(100);
const id = z.string().min(1);
const paging = {
  offset: z.int().nonnegative().default(0),
  limit: z.int().min(1).max(100).default(50),
};
const port = z.int().positive();
const backupId = z.strictObject({ backupId: id });
export const features = {
  list_backups: {
    mode: 'read',
    description:
      'Zálohy otevřeného projektu v tomto prohlížeči od nejnovější. reason: auto (průběžná), manual (ruční), restore (stav před obnovou), unreadable (nečitelná data, nelze obnovit).',
    schema: z.strictObject(paging),
  },
  compare_backup: {
    mode: 'read',
    description:
      'Ověří zálohu a porovná ji s otevřeným projektem po skupinách včetně vazeb. added a removed říkají, co by po obnově přibylo a ubylo. Bez deníku a faktur.',
    schema: backupId,
  },
  preview_create_backup: {
    mode: 'proposal',
    description: 'Navrhne ruční zálohu aktuálního stavu. Vyžaduje potvrzení. Výkres nemění.',
    schema: z.strictObject({}),
  },
  preview_restore_backup: {
    mode: 'proposal',
    description:
      'Navrhne obnovu zálohy z list_backups. Po potvrzení se otevře jako samostatná stavba, dosavadní zůstane v Moje stavby a mezi zálohami (reason restore). Vrátí se obnovou této zálohy, ne přes undo_proposal.',
    schema: backupId,
  },
  list_products: {
    mode: 'read',
    description:
      'Společný katalog s cenami v Kč za ks nebo m, zdroji a technickými parametry. Hledá i podle výrobce a objednacího čísla.',
    schema: z.strictObject({
      ...paging,
      search: z.string().default(''),
      catalog: z.enum(['electrical', 'led', 'din', 'series', 'cable', 'rack', 'block']).optional(),
    }),
  },
  preview_add_din: {
    mode: 'proposal',
    description: 'Přidá model DIN z list_products do rozvaděče včetně parametrů.',
    schema: z.strictObject({ panelId: id, modelCode: id, label: id.optional() }),
  },
  list_product_catalogs: {
    mode: 'read',
    description:
      'Dostupné kategorie elektro, rámečky, tvárnice, kabely a modely racku. Pro elektro položky použij list_catalog.',
    schema: z.strictObject({}),
  },
  preview_products: {
    mode: 'proposal',
    description:
      'Nové položky bez vzoru. Elektro podle category, ostatní podle catalog (series, block v mm, cable, rack, din s parameters). Porty switche od 1 v pořadí. Po potvrzení jsou v katalogu projektu.',
    schema: z.strictObject({ items: z.array(newProduct).min(1).max(50) }),
  },
  preview_add_rack_device: {
    mode: 'proposal',
    description: 'Přidat uložený model přístroje do racku z list_rack_models.',
    schema: z.strictObject({
      rackId: id,
      kind: rackKind,
      modelCode: id,
      label: id.optional(),
      positionU: port.optional(),
    }),
  },
  list_rack_models: {
    mode: 'read',
    description: 'Dostupné modely přístrojů racku, porty, rychlosti a rozpočty PoE.',
    schema: z.strictObject({}),
  },
  preview_add_switch: {
    mode: 'proposal',
    description:
      'Přidat switch do racku podle kódu z list_rack_models. Bez positionU použije první volné místo.',
    schema: z.strictObject({
      rackId: id,
      modelCode: id,
      label: id.optional(),
      positionU: port.optional(),
    }),
  },
  preview_catalog_items: {
    mode: 'proposal',
    description:
      'Vytvořit vlastní položky projektu ze vzorů list_catalog. Zdědí technické parametry vzoru. Po schválení lze nové kódy použít v preview_add_devices.',
    schema: z.strictObject({
      items: z
        .array(
          z.strictObject({
            baseCode: id,
            code: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,79}$/),
            name: z.string().trim().min(1).max(180),
            manufacturer: id.optional(),
            series: id.optional(),
            orderCode: id.optional(),
            priceCzk: z.number().nonnegative().optional(),
            datasheetUrl: stripInput.shape.url,
            poeW: z.number().nonnegative().optional(),
          }),
        )
        .min(1)
        .max(50),
    }),
  },
  preview_add_devices: {
    mode: 'proposal',
    description:
      'Přidat prvky z list_catalog do výkresu. Souřadnice v mm, ID z list_geometry. Dávka se schvaluje jako celek.',
    schema: z.strictObject({
      devices: z
        .array(
          z.strictObject({
            catalogCode: id,
            floorId: id,
            label: id.optional(),
            heightMm: z.number().nonnegative().optional(),
            placement: z.union([
              z.strictObject({
                kind: z.literal('free'),
                x: z.number(),
                y: z.number(),
                rotationDeg: z.number().default(0),
              }),
              z.strictObject({
                kind: z.literal('wall'),
                wallId: id,
                offsetMm: z.number().nonnegative(),
                side: z.enum(['left', 'right']),
              }),
              z.strictObject({
                kind: z.literal('opening'),
                openingId: id,
                alongMm: z.number().nonnegative(),
                side: z.enum(['left', 'right']),
              }),
            ]),
          }),
        )
        .min(1)
        .max(100),
    }),
  },

  preview_switch_port: {
    mode: 'proposal',
    description:
      'Nastaví port switche od 1. Rychlost v Mb/s, null ji smaže. SFP vypíná PoE. Vyžaduje potvrzení.',
    schema: z.strictObject({
      switchDeviceId: id,
      port,
      poe: z.boolean().optional(),
      sfp: z.boolean().optional(),
      speedMbps: z.int().positive().nullable().optional(),
    }),
  },
  preview_rack_size: {
    mode: 'proposal',
    description: 'Rozměry racku v U a mm. Šířku nebo hloubku lze vymazat pomocí null.',
    schema: z.strictObject({
      rackId: id,
      heightU: z.int().positive().optional(),
      widthMm: z.number().positive().nullable().optional(),
      depthMm: z.number().positive().nullable().optional(),
    }),
  },
  list_racks: {
    mode: 'read',
    description: 'Racky, obsazení v U, přístroje a nastavení kabeláže.',
    schema: z.strictObject({ ...paging, rackId: id.optional() }),
  },
  list_ports: {
    mode: 'read',
    description: 'Porty přístrojů racku od 1. Volné znamená bez evidované vazby.',
    schema: z.strictObject({
      ...paging,
      rackId: id.optional(),
      rackDeviceId: id.optional(),
      freeOnly: z.boolean().optional(),
    }),
  },
  list_network: {
    mode: 'read',
    description:
      'Datové a koaxiální porty od 1 včetně nezapojených, místnost, kabel, panel a switch.',
    schema: z.strictObject({
      ...paging,
      rackId: id.optional(),
      deviceId: id.optional(),
      roomId: id.optional(),
      unconnectedOnly: z.boolean().optional(),
    }),
  },
  poe_report: {
    mode: 'read',
    description:
      'PoE přístroje, příkon a rezerva ve W pro každý switch. null znamená neznámou hodnotu.',
    schema: z.strictObject({}),
  },
  validate_network: {
    mode: 'read',
    description: 'Nezapojené porty, PoE a nálezy na datových a koaxiálních kabelech.',
    schema: z.strictObject(paging),
  },
  bill_of_materials: {
    mode: 'read',
    description:
      'Společný výkaz celé stavby: prvky, rámečky, krabice, rozvaděče, KNX, osvětlení, kabely, racky, patch kabely, zdivo, překlady, věnce, izolace a práce. Množství v ks, m, m², ceny v Kč. roomId omezí na místnost (none = společné položky), entityId na řádky jednoho prvku, rámečku, stěny nebo otvoru. sources=true přidá ID zdrojů každého řádku. comparison porovnává součet místností s celkem, issues jsou neúplné stěny.',
    schema: z.strictObject({
      offset: paging.offset,
      limit: z.int().min(1).max(500).default(100),
      roomId: id.optional(),
      entityId: id.optional(),
      group: z.enum(BOM_GROUPS).optional(),
      sources: z.boolean().default(false),
    }),
  },
  network_bom: {
    mode: 'read',
    description:
      'Podrobnosti slaboproudu: porty, zakončení, kabely a propojky panel–switch. Stejné kusy už obsahuje bill_of_materials, nesčítat.',
    schema: z.strictObject({}),
  },
  preview_circuits: {
    mode: 'proposal',
    description:
      'Automatický návrh zapojení podle editoru: rozdělení do obvodů, jističe a aktory, fáze, ovládání, KNX linie a adresy. Bez deviceIds přepočítá nepřipojené prvky a dřívější návrh, s deviceIds zapojí jen vyjmenované. Ruční a zamčené zapojení zůstane. Typ instalace a limity na obvod nastav předem příkazy project.setInstallMode a project.setRuleOverride. Upozornění jsou na začátku changes.',
    schema: z.strictObject({ deviceIds: z.array(id).min(1).max(500).optional() }),
  },
  preview_route_network: {
    mode: 'proposal',
    description:
      'Automatický návrh celé sítě kabelových tras podle editoru, včetně připojení dosud nezapojených prvků. Nahradí jen dřívější automatické úseky, ruční a zamčené zůstanou. Režim, topologii a odstupy nastav předem příkazem project.setAutoRoute. Upozornění jsou na začátku changes. Jednotlivé kabely mění preview_routing.',
    schema: z.strictObject({}),
  },
  preview_strip_swap: {
    mode: 'proposal',
    description:
      'Vymění LED pásek za jiný typ z list_catalog. Zachová polohu, délku, skupinu i vyhovující zapojení. V changes uvede, co se odpojí a proč a kde se změní kanály. scope: one jen tento úsek, light celé světlo (výchozí), type všechny pásky stejného typu. Zamčené pásky vynechá.',
    schema: z.strictObject({
      deviceId: id,
      catalogCode: id,
      scope: z.enum(['one', 'light', 'type']).default('light'),
    }),
  },
  preview_cabling: {
    mode: 'proposal',
    description:
      'Automatický návrh zapojení dat a TV do racků podle editoru, včetně panelů a switchů. Potvrzuje uživatel.',
    schema: z.strictObject({}),
  },
  preview_port_link: {
    mode: 'proposal',
    description:
      'Ruční propojení na patch panel nebo TV rozbočovač. Čísla portů od 1. Vynechání switche zruší jeho přiřazení. Ruční spoj se zamkne. Potvrzuje uživatel.',
    schema: z.strictObject({
      deviceId: id,
      kind: z.enum(['data', 'coax']),
      port,
      rackDeviceId: id,
      rackPort: port,
      switchDeviceId: id.optional(),
      switchPort: port.optional(),
    }),
  },
  read_strip_product: {
    mode: 'read',
    description:
      'Předvyplní parametry LED pásku z veřejné stránky e-shopu. Ověř údaje před uložením.',
    schema: z.strictObject({ url: z.string().max(2048) }),
  },
  preview_strip_type: {
    mode: 'proposal',
    description:
      'Přidá typ pásku do katalogu projektu. Cena Kč/m, výkon W/m a tok lm/m. U CCT je první kanál teplý a cool studený. Po potvrzení použij kód z list_catalog pro device.create.',
    schema: stripInput,
  },
  list_editor_commands: {
    mode: 'read',
    description:
      'Příkazy editoru (search podle názvu, schemas=true pro detaily, příznak private vyžaduje samostatný souhlas) a schémata payload pro preview_edit, entity command, action update, data {type,payload}.',
    schema: z.strictObject({ search: z.string().optional(), schemas: z.boolean().optional() }),
  },
  read_project_section: {
    mode: 'read',
    description:
      'Položky projektu včetně racků, vybavení, nastavení, vazeb a importů. Bez section vrátí dostupné sekce. Pro mapy lze vybrat id.',
    schema: z.strictObject({
      section: z.string().optional(),
      id: id.optional(),
      offset: z.int().nonnegative().optional(),
      limit: z.int().min(1).max(100).optional(),
    }),
  },
  masonry_plan: {
    mode: 'read',
    description:
      'Kladečský plán průběžné stěny v mm včetně otvorů, vazby rohů, překladů a dořezů. Volitelně pouze jedna řada.',
    schema: z.strictObject({ wallId: id, row: z.int().positive().optional() }),
  },
  export_ets: {
    mode: 'read',
    description: 'Skupinové adresy KNX pro ETS jako CSV nebo XML.',
    schema: z.strictObject({ format: z.enum(['csv', 'xml']) }),
  },
  power_report: {
    mode: 'read',
    description: 'Bilance LED zdrojů a PoE, volitelně zatížení kanálů aktoru.',
    schema: z.strictObject({ panelDeviceId: id.optional() }),
  },
  simulate_lighting: {
    mode: 'read',
    description:
      'Orientační přímé osvětlení místnosti bez odrazů a denního světla. ID z list_geometry. Volitelné levelPct pro skupinu, warmPct a coolPct pro společné CCT výstupy. Výchozí jas 100 %. Simulace se neukládá.',
    schema: z.strictObject({
      roomId: id,
      planeMm: z.number().nonnegative().optional(),
      settings: z
        .array(
          z.strictObject({
            deviceId: id,
            levelPct: pct.optional(),
            warmPct: pct.optional(),
            coolPct: pct.optional(),
          }),
        )
        .max(500)
        .optional(),
    }),
  },
  preview_light_group: {
    mode: 'proposal',
    description:
      'Spojí jas i kabeláž LED pásků. wire=false spojí pouze jas. split=true ponechá kabeláž. Stejný fyzický výstup zůstává spojený. Potvrzuje uživatel.',
    schema: z.strictObject({
      deviceIds: z.array(id).min(2).max(100),
      wire: z.boolean().optional(),
      split: z.boolean().optional(),
    }),
  },
} as const;
export type Feature = keyof typeof features;
export function isFeature(name: string): name is Feature {
  return Object.hasOwn(features, name);
}
export const featureTools = Object.entries(features).map(([name, f]) => ({
  name,
  description: f.description,
  inputSchema: z.toJSONSchema(f.schema, { target: 'draft-7' }),
  annotations: { readOnlyHint: f.mode === 'read', destructiveHint: false },
}));
