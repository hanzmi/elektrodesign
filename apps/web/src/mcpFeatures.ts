import { presentationSchema } from '../../../packages/core/src/presentation';
import { viewImageSchema } from '../../../packages/core/src/view-image';
import { WIFI_BAND_NAMES, newProduct, rackKind } from '../../../packages/catalog/src/schema';
import { z } from 'zod';
import { ASSEMBLY_GROUPS } from '../../../packages/electrical/src/assembly/groups';
import { BOM_GROUPS } from '../../../packages/electrical/src/bom-groups';
import { INSTALL_MODES } from '../../../packages/core/src/model';
import { SOCKET_LOAD_TYPES } from '../../../packages/core/src/socket-load';
import { BULK_FIELDS } from '../../../packages/electrical/src/bulk-fields';
import { FLOOR_TRADES } from '../../../packages/electrical/src/plan/floor-trades';
import { AUTO_PIPE_GROUPS } from '../../../packages/services/src/pipe-groups';
import { SEARCH_KINDS } from '../../../packages/electrical/src/search-kinds';
import { HIDDEN_LAYERS } from '../../../packages/electrical/src/hidden-layers';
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
const radioMaterial = z.enum(['brick', 'concrete', 'plasterboard', 'wood', 'glass']);
const id = z.string().min(1);
const pipeEnd = z.strictObject({ partId: id, end: z.int().min(0).max(7) });
const pipeQuery = z.strictObject({
  catalog: z
    .strictObject({
      search: z.string().max(160).optional(),
      maker: z.string().max(120).optional(),
      profileId: id.optional(),
      compatibleOnly: z.boolean().optional(),
    })
    .optional(),
  runId: id.optional(),
  /** Volný konec; null = začátek prázdné sestavy. */
  on: pipeEnd.nullable().optional(),
  preview: z
    .array(
      z.strictObject({
        productId: id,
        own: z.int().min(0).max(7).optional(),
        side: z.enum(['left', 'right', 'up', 'down']).optional(),
        risePct: z.number().min(-1000).max(1000).nullable().optional(),
        rollDeg: z.number().min(-360).max(360).optional(),
        trimMm: z.number().nonnegative().optional(),
        plainMm: z.number().positive().nullable().optional(),
        exit: z.int().min(0).max(7).optional(),
      }),
    )
    .min(1)
    .max(200)
    .optional(),
  fill: z
    .strictObject({
      target: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('unit'), id }),
        z.strictObject({ kind: z.literal('node'), id }),
        z.strictObject({ kind: z.literal('end'), ...pipeEnd.shape }),
        z.strictObject({
          ...{ kind: z.literal('place'), floorId: id },
          ...{ x: z.number(), y: z.number(), zMm: z.number() },
        }),
      ]),
      productIds: z.array(id).max(200).optional(),
    })
    .optional(),
  split: z
    .strictObject({
      ...{ routeId: id, fromNodeId: id, profileId: id },
      joint: z.enum(['socket', 'spigot']),
    })
    .optional(),
});
const paging = {
  offset: z.int().nonnegative().default(0),
  limit: z.int().min(1).max(100).default(50),
};
const port = z.int().positive();
export const derivedProduct = z.strictObject({
  baseCode: id,
  code: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,79}$/),
  name: z.string().trim().min(1).max(180),
  manufacturer: id.optional(),
  series: id.optional(),
  orderCode: id.optional(),
  priceCzk: z.number().nonnegative().optional(),
  datasheetUrl: stripInput.shape.url,
  poeW: z.number().nonnegative().optional(),
  speedMbps: z.int().positive().optional(),
});
const backupId = z.strictObject({ backupId: id });
const pipeLevel = z.strictObject({
  laying: z.enum(['floorConduit', 'ceilingConduit']),
  zMm: z.number().min(-10_000).max(20_000).optional(),
});
/** Návrhy, jejichž výsledek jde spočítat předem. Zálohy výkres nemění. */
export const COMPARABLE = [
  'preview_edit',
  'preview_changes',
  'preview_wiring',
  'preview_routing',
  'preview_add_din',
  'preview_products',
  'preview_add_rack_device',
  'preview_add_switch',
  'preview_catalog_items',
  'preview_add_devices',
  'preview_switch_port',
  'preview_rack_size',
  'preview_circuits',
  'preview_phase_balance',
  'preview_cable_remedy',
  'preview_route_network',
  'preview_pipes',
  'preview_strip_swap',
  'preview_replace_product',
  'preview_bulk_edit',
  'preview_cabling',
  'preview_alarm',
  'preview_port_link',
  'preview_rack_link',
  'preview_item_status',
  'preview_strip_type',
  'preview_light_group',
] as const;
export type Comparable = (typeof COMPARABLE)[number];
export const features = {
  compare_alternatives: {
    mode: 'read',
    description:
      'Porovná 1 až 4 alternativy s výkresem i mezi sebou, nic nemění a nečeká na potvrzení. Každá má name, tool (výchozí preview_edit) a args téhož nástroje. Vrací počty nálezů, délku kabelů v mm, náklady v Kč, change proti výkresu a introduced a resolved s příčinou cause a opravou fix (null = neuvedena). unknown jsou kabely bez délky a unpriced řádky bez ceny, v součtech chybí. Vybranou alternativu pošli stejným nástrojem ke schválení.',
    schema: z.strictObject({
      alternatives: z
        .array(
          z.strictObject({
            name: z.string().trim().min(1).max(80),
            tool: z.enum(COMPARABLE).default('preview_edit'),
            args: z.record(z.string(), z.unknown()).default({}),
          }),
        )
        .min(1)
        .max(4),
    }),
  },
  list_proposals: {
    mode: 'read',
    description:
      'Historie návrhů projektu v tomto prohlížeči od nejnovějšího: nástroj, čas, stav, profese, popis změn a dopad na nálezy, délky a náklady. Popis soukromých změn chybí (private).',
    schema: z.strictObject(paging),
  },
  export_document: {
    mode: 'read',
    description:
      'Výkresová dokumentace stejná jako z aplikace. floor (pdf, svg, dxf; bez floorId všechna podlaží), building (ifc, glb, zip; celá stavba: ifc = IFC4 v mm se stálým označením prvků, glb = plochy a materiály v metrech, zip = balíček pro Blender s kamerami, světly, Sluncem v čase utc a protokolem; layers přidá rozvody, furniture vybavení, surroundings okolí, lights svítidla, anonymous skryje názvy; odpověď má omitted = co v souboru chybí), image (png; kvalitní obrázek z uloženého pohledu viewId, spočítaný po paprscích; image mění width, height, samples = paprsků na bod, bounces = odrazy, denoise, ev = expozice nebo null podle obrazu, utc čas, lights svítidla; výchozí je nastavení uložené u pohledu, jinak 960 × 540 a 16 paprsků; odpověď má image = údaje a revizi, omitted = odlišnosti od zadaných materiálů; luxy z obrazu nečti, ty dává osvětlení; velký obrázek trvá minuty), panelSchema a panelDocs (pdf, svg; bez panelId všechny rozvaděče), panelModel (glb, panelId), rackDocs (pdf, svg; patch list a štítky, bez rackId všechny racky), walls (pdf, svg; roomId, nebo wallId a side), complete (pdf, svg; dokumentace pro elektrikáře v jednom souboru: titulní strana, podlaží, rozvaděče, racky, kabelová tabulka a soupis materiálu bez cen), foundationSheets (pdf, svg; montážní listy základů pro stavbu: plány a řezy pasů, výztuž, tvárnice po řadách s čísly a dořezy, vrstvy, deska, síť, zemnič s kontrolou před zakrytím; stage vybere etapu, foundationPart část, paper A4 (výchozí) nebo A3, landscape na šířku; neplatná pokládka sítě se nekreslí), foundationOrder (xlsx; nákup základů a uzemnění: souhrn, zdroje množství, betonáže, řezy, spoje a výrobky; stage vybere etapu, none = části bez etapy, prices přidá list s cenami; neúplný sešit má v názvu i v přehledu Rozpracováno), drawings (pdf, svg, dxf; sada stavebních výkresů, dxf je jeden soubor AC1015 s modelem 1:1 v mm a rozvržením pro každý list; sheets vybere listy podle čísla z drawing_set, trades přidá půdorysy profesí, mono = černobíle, anonymous skryje údaje v razítku; odpověď má omitted = co v souboru chybí). scale, paper (A3, A2) a trade platí pro podlaží, trade volí obsah podlaží: electrical (výchozí), lowVoltage, water (i kanalizace), heating, ventilation, earthing (i hromosvod), all (koordinační výkres). Větší soubor má víc částí: pošli documentId a part od 2, obsah blob dekóduj a spoj v pořadí.',
    schema: z.strictObject({
      document: z
        .enum([
          'floor',
          'building',
          'image',
          'panelSchema',
          'panelDocs',
          'panelModel',
          'rackDocs',
          'walls',
          'complete',
          'foundationOrder',
          'foundationSheets',
          'drawings',
        ])
        .optional(),
      format: z.enum(['pdf', 'svg', 'dxf', 'glb', 'ifc', 'xlsx', 'zip', 'png']).optional(),
      floorId: id.optional(),
      panelId: id.optional(),
      roomId: id.optional(),
      wallId: id.optional(),
      side: z.enum(['left', 'right']).optional(),
      scale: z.union([z.literal(50), z.literal(100)]).optional(),
      paper: z.enum(['A4', 'A3', 'A2']).optional(),
      rackId: id.optional(),
      trade: z.enum(FLOOR_TRADES).optional(),
      stage: z.union([z.int().min(1).max(99), z.literal('none')]).optional(),
      prices: z.boolean().optional(),
      foundationPart: z.enum(ASSEMBLY_GROUPS).optional(),
      landscape: z.boolean().optional(),
      sheets: z.array(z.string().max(12)).max(200).optional(),
      trades: z.array(z.enum(FLOOR_TRADES)).max(FLOOR_TRADES.length).optional(),
      mono: z.boolean().optional(),
      anonymous: z.boolean().optional(),
      layers: z.array(z.enum(HIDDEN_LAYERS)).max(HIDDEN_LAYERS.length).optional(),
      furniture: z.boolean().optional(),
      surroundings: z.boolean().optional(),
      lights: z.boolean().optional(),
      utc: z.iso.datetime().optional(),
      viewId: id.optional(),
      image: viewImageSchema.omit({ at: true, lights: true }).partial().optional(),
      documentId: id.optional(),
      part: z.int().positive().optional(),
    }),
  },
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
      catalog: z
        .enum(['electrical', 'led', 'din', 'accessory', 'series', 'cable', 'rack', 'block'])
        .optional(),
    }),
  },
  preview_add_din: {
    mode: 'proposal',
    description: 'Přidá model DIN z list_products do rozvaděče včetně parametrů.',
    schema: z.strictObject({ panelId: id, modelCode: id, label: id.optional() }),
  },
  find_objects: {
    mode: 'read',
    description:
      'Najde místnosti, rozvaděče, jejich přístroje, racky, prvky, kabely, zařízení TZB, skupinové adresy a části základů a uzemnění (P1.2, B1, S1, Z1, U2, V1, K1.3) podle názvu, označení, značky z montážního listu, místnosti, podlaží nebo ID. Stejné hledání jako Ctrl+K. U kabelu je id prvek, ke kterému vede.',
    schema: z.strictObject({
      ...paging,
      query: z.string().trim().min(1).max(200),
      kinds: z.array(z.enum(SEARCH_KINDS)).min(1).optional(),
    }),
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
      'Nové položky bez vzoru. Elektro podle category, ostatní podle catalog (series, block v mm, cable, rack, din s parameters). Porty switche od 1 v pořadí. Po potvrzení jsou v katalogu projektu. Výrobek i jeho umístění v jedné dávce umí preview_edit s entitou product.',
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
      items: z.array(derivedProduct).min(1).max(50),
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
      'Nastaví port switche nebo routeru od 1. Rychlost v Mb/s a nejvyšší výkon PoE ve W, null je smaže. SFP vypíná PoE. Vyžaduje potvrzení.',
    schema: z.strictObject({
      switchDeviceId: id,
      port,
      poe: z.boolean().optional(),
      sfp: z.boolean().optional(),
      speedMbps: z.int().positive().nullable().optional(),
      poeW: z.number().positive().nullable().optional(),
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
    description:
      'Racky, volná místa v U (free od shora, longestFreeU), přístroje a nastavení kabeláže.',
    schema: z.strictObject({ ...paging, rackId: id.optional() }),
  },
  list_ports: {
    mode: 'read',
    description:
      'Porty přístrojů racku od 1. Volné znamená bez evidované vazby. capability je schopnost portu podle modelu (null = model ji neuvádí), overCapability čím ji nastavení překračuje.',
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
    description:
      'Nezapojené porty, rychlost a PoE portů, propojení přístrojů a nálezy na datových a koaxiálních kabelech.',
    schema: z.strictObject(paging),
  },
  bill_of_materials: {
    mode: 'read',
    description:
      'Společný výkaz celé stavby: prvky, rámečky, krabice, rozvaděče, KNX, osvětlení, kabely, racky, patch kabely, zdivo, překlady, věnce, izolace, povrchy místností, sádrokartonové příčky a práce. Množství v ks, m, m², ceny v Kč. roomId omezí na místnost (none = společné položky), entityId na řádky jednoho prvku, rámečku, stěny nebo otvoru. sources=true přidá ID zdrojů každého řádku. comparison porovnává součet místností s celkem, issues jsou neúplné stěny.',
    schema: z.strictObject({
      offset: paging.offset,
      limit: z.int().min(1).max(500).default(100),
      roomId: id.optional(),
      entityId: id.optional(),
      group: z.enum(BOM_GROUPS).optional(),
      sources: z.boolean().default(false),
    }),
  },
  cost_report: {
    mode: 'read',
    description:
      'Rozpočet celé stavby nad bill_of_materials v Kč. mode volí uživatel nebo cost.updateSettings: selfBuild (svépomoc, výchozí) má ceny s DPH bez prodeje a nabídek, company (firma) ceny bez DPH. Přepnutí ceny nepřepočítá. buyQty je množství k nákupu s prořezem (wastePct) a balením (packQty); buyFrom říká, co ho určilo: plan = nářez nebo pokládka a order = objednávka betonu místo skupinového prořezu, own, group. priceCzk je nákupní cena a priceSource její zdroj: own ruční, offer vybraná nabídka, rate pracnost krát hodinová sazba, plan cena rolí a tyčí z nářezu uzemnění, catalog. orphanPrices jsou ruční ceny základů, uzemnění a potrubí, jejichž řádek po změně výrobku zmizel; to jsou řádky stejného druhu bez ceny a převod {from, to} zapíše price.move, jen když jde o tentýž výrobek. priceInfo je datum a původ ceny, null neznámý. minutes je pracnost práce v minutách na jednotku. Jen firma: salePriceCzk je prodejní cena, ownSale ruční, summary má i prodej, marži a DPH, null znamená nezadáno. only vybere řádky bez nákupní (unpriced) nebo prodejní ceny (unsold). Mění se příkazy price.set (více cen s datem a zdrojem najednou), project.materialPrice, cost.updateSettings (workRateCzk je hodinová sazba), cost.setGroupWaste a cost.updateItem (minutes).',
    schema: z.strictObject({
      offset: paging.offset,
      limit: z.int().min(1).max(500).default(100),
      only: z.enum(['unpriced', 'unsold']).optional(),
    }),
  },
  compare_offers: {
    mode: 'read',
    description:
      'Jen v režimu firmy (mode company). Porovná nabídky dodavatelů a jejich verze nad množstvím k nákupu, ceny v Kč bez DPH. Bez offerIds všechny. cells jsou ve stejném pořadí jako offers, null = nabídka položku neoceňuje, best = nejnižší náklad, changeCzk = změna proti předchozí verzi. commonCzk sčítá jen položky oceněné ve všech nabídkách, missing je materiál bez ceny v nabídce. Nabídku uloží offer.save (stejný dodavatel a číslo bez id = nová verze), vybere offer.use. Ruční ceny mají vždy přednost, zamčenou nabídku nelze měnit.',
    schema: z.strictObject({
      offset: paging.offset,
      limit: z.int().min(1).max(200).default(50),
      offerIds: z.array(id).min(1).max(20).optional(),
    }),
  },
  procurement_report: {
    mode: 'read',
    description:
      'Plán, objednáno, dodáno a namontováno po položkách výkazu včetně stavového štítku pro místnost roomId (none = společné položky), bez ní celá stavba. Zapisuje procurement.set. Porovnání s fakturami je soukromé, viz read_private_section, sekce invoicePlan.',
    schema: z.strictObject({
      offset: paging.offset,
      limit: z.int().min(1).max(500).default(100),
      roomId: id.optional(),
    }),
  },
  preview_item_status: {
    mode: 'proposal',
    description:
      'Nastaví stavový štítek položkám výkazu (keys z procurement_report) v místnosti roomId, bez ní všude. statusId ze statuses v procurement_report, null štítek zruší. Štítek s krokem step doplní množství do plánu. Samotné štítky mění příkazy cost.saveStatus a cost.removeStatus.',
    schema: z.strictObject({
      keys: z.array(id).min(1).max(100),
      statusId: id.nullable(),
      roomId: id.optional(),
    }),
  },
  network_bom: {
    mode: 'read',
    description:
      'Podrobnosti slaboproudu: porty, zakončení, kabely a propojky panel–switch. Stejné kusy už obsahuje bill_of_materials, nesčítat.',
    schema: z.strictObject({}),
  },
  cable_sizing: {
    mode: 'read',
    description:
      'Dimenzování silových a LED kabelů: úbytek napětí v % od hlavního rozvaděče a kontrola Ib ≤ In ≤ Iz se vstupy, zdrojem a výsledkem ok, over nebo unknown (missing říká, co chybí; upstream v missing znamená, že údaje kabelu stačí a chybí u kabelů blíž k rozvaděči, které vyjmenuje drop.upstream). settings jsou podklady projektu, mění je preview_edit příkazem project.setCableSizing, mez úbytku project.setRuleOverride (CABLE.VOLTAGE_DROP, maxDropPct pro ostatní obvody, maxDropPctLighting pro osvětlení). Výchozí tabulky jsou z veřejného přetisku IEC 60364-5-52, tables je přidá do odpovědi. Hodnoty z norem nevymýšlej, měň je jen podle uživatele.',
    schema: z.strictObject({
      ...paging,
      deviceId: id.optional(),
      circuit: id.optional(),
      status: z.enum(['ok', 'over', 'unknown']).optional(),
      tables: z.boolean().default(false),
    }),
  },
  protection_report: {
    mode: 'read',
    description:
      'Ochrany v síti TN: impedance smyčky v Ω a odpojení (loop), vypínací schopnost proti zkratovému proudu v kA (breaking), selektivita s předřazeným jističem (selectivity) a přepěťové ochrany (spds, na každé stránce všechny). Stav je ok, over, unverified (vyhovuje, ale údaj nemá zdroj nebo je odhad) nebo unknown, missing říká, co chybí. loop.basis odlišuje výpočet (calculated) a měření (measured). Údaje o síti v hlavním rozvaděči mění preview_edit příkazem project.setProtection, měření a doklady výrobce panelDevice.setProtection, vypínací schopnost panelDevice.breakingKa. Měření, zdroje ani údaje výrobce nevymýšlej, zadej jen hodnoty od uživatele nebo z doloženého listu výrobce. Neověřený údaj označ basis estimate.',
    schema: z.strictObject({
      ...paging,
      panelId: id.optional(),
      status: z.enum(['ok', 'over', 'unverified', 'unknown']).optional(),
    }),
  },
  rack_check: {
    mode: 'read',
    description:
      'Kontrola racku: hloubka v mm, teplo přístrojů ve W proti limitu skříně, výkon odevzdaný přes PoE, zátěž UPS a doba zálohy v minutách. Stav je ok, over nebo unknown, missing říká, u čeho chybí údaj. runtime je nejmenší doba podle výrobce pro uvedenou zátěž, z kapacity baterie se nepočítá. Limit skříně mění rack.update (maxHeatW, depthMm), údaje přístroje rackDevice.update (depthMm, powerW). Nevymýšlej je, zadej jen hodnoty od uživatele nebo z listu výrobce.',
    schema: z.strictObject({ rackId: id.optional() }),
  },
  patch_list: {
    mode: 'read',
    description:
      'Patch list: port panelu, prvek, místnost, kabel, délka v mm a port switche. links jsou propojení přístrojů.',
    schema: z.strictObject({ ...paging, rackId: id.optional() }),
  },
  panel_overview: {
    mode: 'read',
    description:
      'Rozvaděče a jejich osazení: označení, přívod (feed) a napájené rozvaděče (feeds), počet řad a modulů, obsazení a nejdelší volné místo v TE. U přístroje poloha (row a index od 0), šířka v TE, výrobek, řadové svorky a souvislosti: above = za čím je (chránič, jistič, zdroj), below = co je za ním, circuits = vývody, které jistí nebo chrání, panels = rozvaděče z nich napájené. Mění preview_edit: panel.update (label), panel.feed, panel.enclosure, panelDevice.add (modelCode, slot nebo place) a panelDevice.move. Nepřípustné místo příkaz odmítne s důvodem; sousedé se jinak rozestoupí.',
    schema: z.strictObject({ panelId: id.optional() }),
  },
  panel_check: {
    mode: 'read',
    description:
      'Kontrola skříně rozvaděče: obsazení a volno v řadách v modulech, rezerva, rozměry v mm, ztrátový výkon ve W proti limitu výrobce skříně, potřebné hřebeny a chybějící objednací čísla. Stav je ok, over nebo unknown, missing říká, u čeho chybí údaj z listu. loadW je horní mez provozních ztrát, ratedW ztráty při jmenovitém proudu. Skříň mění preview_edit příkazem panel.enclosure (dimensionsMm, maxLossW, maxRiseK, reservePct), příslušenství panel.setAccessory a výrobek panelDevice.setModel. Údaje skříně nevymýšlej, zadej jen hodnoty od uživatele nebo z listu výrobce.',
    schema: z.strictObject({ panelId: id.optional() }),
  },
  load_balance: {
    mode: 'read',
    description:
      'Bilance příkonů celé stavby ve W: instalovaný a soudobý příkon po obvodech, rozvaděčích včetně podružných a fázích L1 až L3, proud a návrh hlavního jističe v A. main.status je ok, over nebo unknown, gaps říká, co chybí. Bez součinitele se počítá plný příkon (demandFactor). estimate = zásuvky odhadem podle typu zatížení (device.update socketLoad). Podklady mění preview_edit příkazy project.setLoads, circuit.setLoad, panel.setDemandFactor, účiník project.setCableSizing a hlavní jistič project.updateSettings (mainBreakerA). Soudobost nevymýšlej, zadej jen hodnoty od uživatele.',
    schema: z.strictObject({ ...paging, panelId: id.optional() }),
  },
  preview_phase_balance: {
    mode: 'proposal',
    description:
      'Navrhne vyvážení fází L1 až L3 podle soudobého příkonu a uvede zatížení a hlavní jistič před a po. Mění jen jednofázové obvody s fází z automatického návrhu. Ruční, zamčené a vícefázové zůstanou.',
    schema: z.strictObject({}),
  },
  preview_cable_remedy: {
    mode: 'proposal',
    description:
      'Hromadná náprava kabelů, které podle cable_sizing překračují zatížitelnost nebo úbytek. kind: section = větší průřez z tabulky projektu, breaker = nejvyšší nižší jistič, který kabely i známý příkon snesou, split = nové trasy s oddělenými koridory, aby v trase vedlo méně kabelů. Volbu mezi nimi nech na uživateli. circuits omezí návrh na označení obvodů z cable_sizing. Uvede počet kabelů mimo meze před a po a důvod u obvodů, kde to nejde. Ruční a zamčené kabely, přístroje a trasy zůstanou. LED na malé napětí neřeší. Zkrat, vypínací podmínky a selektivitu neověřuje.',
    schema: z.strictObject({
      kind: z.enum(['section', 'breaker', 'split']),
      circuits: z.array(z.string().min(1).max(200)).min(1).max(500).optional(),
    }),
  },
  preview_circuits: {
    mode: 'proposal',
    description:
      'Automatický návrh zapojení podle editoru: rozdělení do obvodů, jističe a aktory, fáze, ovládání, KNX linie a adresy. Bez deviceIds přepočítá nepřipojené prvky a dřívější návrh, s deviceIds zapojí jen vyjmenované. Ruční a zamčené zapojení zůstane. Typ instalace a limity na obvod nastav předem příkazy project.setInstallMode a project.setRuleOverride. Jističe, chrániče a přepěťovou ochranu doplní podle výchozího jištění z project.setProtectionDefaults; jeho hodnoty si vyžádej od uživatele, nevymýšlej je. Upozornění jsou na začátku changes.',
    schema: z.strictObject({ deviceIds: z.array(id).min(1).max(500).optional() }),
  },
  preview_route_network: {
    mode: 'proposal',
    description:
      'Automatický návrh celé sítě kabelových tras podle editoru, včetně připojení dosud nezapojených prvků. Nahradí jen dřívější automatické úseky, ruční a zamčené zůstanou. Režim, topologii a odstupy nastav předem příkazem project.setAutoRoute. Upozornění jsou na začátku changes. Podlahou preferuje průchody. routesOnly zachová celé zapojení včetně pořadí a KNX. Pro jednorázovou změnu ručního pořadí při průběžném zapojení (chain) zadej manualSocketCircuit, přesné označení jednoho obvodu, např. RP/FA03. Jistič a větve zůstanou stejné. Jednotlivé kabely mění preview_routing.',
    schema: z.strictObject({
      routesOnly: z.boolean().optional(),
      manualSocketCircuit: z.string().trim().min(1).max(200).optional(),
    }),
  },
  preview_pipes: {
    mode: 'proposal',
    description:
      'Automatický návrh tras kanalizace, studené a teplé vody a vzduchu podél stěn od zdroje k zařízením z unit.save. Nahradí jen dřívější automatické úseky zvolených groups, ruční a zamčené zůstanou a návrh na ně naváže. levels: laying floorConduit nebo ceilingConduit a zMm výška osy nad podlahou, u waste výška u napojení. Kanalizace potřebuje nejmenší spád z project.setServices minSlopePct, vyžádej si ho od uživatele. shaftUnitId = zařízení, u kterého vede šachta mezi podlažími, jinak se vybere nejkratší. Upozornění jsou na začátku changes, potom délky, křížení a nálezy kontroly po použití. Průměry nenavrhuje, viz service_check view sizing. Cirkulaci, závlahu a topné potrubí neřeší.',
    schema: z.strictObject({
      groups: z.array(z.enum(AUTO_PIPE_GROUPS)).min(1).optional(),
      levels: z.partialRecord(z.enum(AUTO_PIPE_GROUPS), pipeLevel).optional(),
      wallOffsetMm: z.number().min(0).max(5000).optional(),
      spacingMm: z.number().min(0).max(5000).optional(),
      allowWalls: z.boolean().optional(),
      shaftUnitId: id.optional(),
    }),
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
  preview_replace_product: {
    mode: 'proposal',
    description:
      'Vymění výrobek na místě. id je prvek výkresu (code z list_catalog), přístroj rozvaděče nebo racku (code z list_products). Poloha, zapojení a vlastní hodnoty zůstanou, nevhodný výrobek odmítne s důvodem. code null u přístroje zruší výrobek. LED pásek mění preview_strip_swap.',
    schema: z.strictObject({ id, code: id.nullable() }),
  },
  preview_bulk_edit: {
    mode: 'proposal',
    description:
      'Nastaví společné vlastnosti více prvkům jedním krokem. Zadejte set, nebo copyFrom s výčtem fields z jiného prvku. ID, označení, poloha a vazby se nepřenášejí. Výška a přívod v rámečku platí pro celý rámeček, proto musí být v deviceIds všechny jeho pozice. Zamčený nebo nevhodný prvek celou dávku odmítne s důvodem. Potvrzuje uživatel.',
    schema: z.strictObject({
      deviceIds: z.array(id).min(1).max(500),
      set: z
        .strictObject({
          heightMm: z.number().positive(),
          cableEntry: z.enum(['floorConduit', 'ceilingConduit']).nullable(),
          installMode: z.enum(INSTALL_MODES).nullable(),
          socketLoad: z.enum(SOCKET_LOAD_TYPES).nullable(),
          catalogCode: id,
        })
        .partial()
        .optional(),
      copyFrom: z
        .strictObject({ deviceId: id, fields: z.array(z.enum(BULK_FIELDS)).min(1) })
        .optional(),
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
  preview_rack_link: {
    mode: 'proposal',
    description:
      'Propojí router a switch nebo dva switche, i mezi racky. Porty od 1. S id přepojí stávající spoj. Optika a DAC potřebují SFP na obou koncích. Délka v metrech. Odpojení: rackLink.remove. Potvrzuje uživatel.',
    schema: z.strictObject({
      id: id.optional(),
      a: z.strictObject({ rackDeviceId: id, port }),
      b: z.strictObject({ rackDeviceId: id, port }),
      medium: z.enum(['copper', 'fiber', 'dac']),
      lengthM: z.number().positive().nullable().optional(),
      locked: z.boolean().optional(),
    }),
  },
  wifi_coverage: {
    mode: 'read',
    description:
      'Orientační odhad pokrytí Wi-Fi na podlaží ze vzdálenosti a útlumu stěn, otvorů a stropů (ITU-R P.2040-4), bez odrazů, rušení a směrovosti antény (za směrovým AP je odhad příliš příznivý). rooms: pokrytá plocha v procentech, nejslabší místo v dBm a hlavní AP. aps.state noPower znamená, že katalog nezná výkon a AP se nepočítá, dokud nezadáš fallbackEirpDbm. Materiály stěn projekt nezná: zeptej se uživatele a předej je ve walls, jinak se počítá plná cihla a sádrokarton. Nic neukládá.',
    schema: z.strictObject({
      floorId: id,
      band: z.enum(WIFI_BAND_NAMES).optional(),
      limitDbm: z.number().min(-100).max(-20).optional(),
      receiverMm: z.number().min(0).max(3000).optional(),
      fallbackEirpDbm: z.number().min(0).max(30).optional(),
      walls: z
        .partialRecord(z.enum(['exterior', 'loadBearing', 'partition', 'drywall']), radioMaterial)
        .optional(),
      slab: radioMaterial.optional(),
    }),
  },
  network_plan: {
    mode: 'read',
    description:
      'VLAN s podsítěmi IPv4, bránou a rozsahem DHCP a adresy prvků a přístrojů racku. issues hlásí konflikty: duplicateVid, subnetOverlap, gatewayOutside, dhcpOutside, gatewayInDhcp, u adres outside, duplicate, gateway, inDhcp a subnetMissing. ip null = DHCP. Zapisuje preview_edit příkazy vlan.set, vlan.remove, netAddress.set a netAddress.remove. Slouží jen jako evidence, nastavení zařízení nemění.',
    schema: z.strictObject({ ...paging, vlanId: id.optional() }),
  },
  alarm_system: {
    mode: 'read',
    description:
      'Zabezpečení (EZS): ústředny a expandéry s obsazením vstupů, podsystémy, zóny a zapojení čidel (items). Vstupy od 0. connection: input = hvězda na vstup, bus = sběrnice (afterDeviceId je předchozí prvek), output, wireless. issues: noZone, noTamper, zoneType (kouř, CO a voda potřebují svůj typ nebo 24h), alsoKnx (čidlo je i na vstupu KNX), duplicateNumber, emptyZone, noPartition, knxMissing. unlinked jsou nezapojené prvky, withoutUnit ústředny bez záznamu. Zapisuje preview_edit příkazy alarmUnit.set, alarmPartition.set, alarmZone.set, alarmLink.set a jejich remove.',
    schema: z.strictObject({ ...paging, panelId: id.optional() }),
  },
  alarm_check: {
    mode: 'read',
    description:
      'Kontrola EZS. supplies: odběr při poplachu proti proudu zdroje v mA a kapacita baterie v Ah pro dobu zálohy. Stav je ok, over nebo unknown, missing říká, u kterého prvku chybí odběr. Baterie je ok jen se známým využitelným podílem kapacity. Odběry zadává alarmUnit.set (standbyMa, supplyMa, batteryAh, backupHours) a alarmLink.set (standbyMa, alarmMa), obecnou dobu zálohy a využití pravidlo EZS.BACKUP (backup_h, usablePct). Nevymýšlej je, zadej jen hodnoty od uživatele nebo z listu výrobce. openings: okna a dveře v obvodových stěnách a ty bez místnosti z obou stran, cover contact, contactUnlinked, knx, room (čidlo v místnosti) nebo none. Dosah čidel se neposuzuje.',
    schema: z.strictObject({}),
  },
  preview_alarm: {
    mode: 'proposal',
    description:
      'Automatický návrh zapojení nezapojených prvků EZS: čidlo na nejbližší volný vstup a do vlastní zóny, klávesnice a prvky sběrnice řetězem, siréna na výstup. Stávající zapojení nemění. deviceIds omezí návrh na vybrané prvky. Potvrzuje uživatel.',
    schema: z.strictObject({ deviceIds: z.array(id).min(1).max(500).optional() }),
  },
  network_topology: {
    mode: 'read',
    description:
      'Schéma sítě: routery a switche po úrovních, jejich propojení, rychlosti, moduly, připojené prvky a nálezy. Porty od 1.',
    schema: z.strictObject({}),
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
      'Kladečský plán průběžné stěny v mm včetně otvorů, vazby rohů, překladů a dořezů. balance dává po řadách celé kusy, dořezy, objem zdiva a odpad. Volitelně pouze jedna řada.',
    schema: z.strictObject({ wallId: id, row: z.int().positive().optional() }),
  },
  space_check: {
    mode: 'read',
    description:
      'Prostupy a kolize kabelů a potrubí se stavbou. items: wall a slab = prostup stěnou a stropem, lintel a ring = zásah do překladu a věnce, crossing = křížení potrubí s vedením. state: open = bez návrhu, planned = navržený, approved = schválený prostup. collisions jsou zásahy bez schválení a křížení. needMm je nejmenší rozměr bez izolace a dilatace, u kabelů bez jejich průměru (ten se nezadává, proto může být 0). Prostup zapisují příkazy passage.save, passage.approve a passage.remove, potrubí je trasa s discipline water, waste, heating, ventilation nebo gas a diameterMm. issues hlásí rozdíly výšek stěn a podlaží. section vrátí svislý řez stavbou od from k to: tělesa s rozsahem podél řezu a výškami nad ±0. Pro řez skrz připnutý bod z foundation_check použij section.projectCoordinates=true (posun a otočení podlaží). scene=true přidá osy, orientaci projektu a podlaží (null bez zadaného severu) a stránkovaná tělesa, otvory a střechy v mm vůči ±0 se stabilními klíči. opening.parts obsahuje schematické díly v mm (u podél axis od středu, v doprava od osy, z od spodní hrany), deviceIds jsou vazby prvků. Profily nepatří do výkazu. opening.normal míří ke kameře, outsideInferred označuje odhad vnější strany podle obrysu stavby nebo sousední místnosti.',
    schema: z.strictObject({
      collisionsOnly: z.boolean().optional(),
      scene: z.boolean().optional(),
      section: z
        .strictObject({
          projectCoordinates: z.boolean().optional(),
          from: z.strictObject({ x: z.number(), y: z.number() }),
          to: z.strictObject({ x: z.number(), y: z.number() }),
        })
        .optional(),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(200).default(50),
    }),
  },
  service_check: {
    mode: 'read',
    description:
      'Pro view pipeCatalog lze v pipes.catalog filtrovat search (název, výrobce, kód, materiál, DN, délka, úhel), maker a profileId. S pipes.runId a pipes.on (volný konec, null pro začátek) vrací own (index protikusu), reason (profile, joint, selectEnd) a podporuje compatibleOnly. Shoda spojů neověřuje úplnost rozměrů ani kolize. Potrubní rozvody: vzduchotechnika, voda, kanalizace a závlaha. view: issues = nálezy (nenapojená přípojka, chybějící průtok, smyčka, protispád, malý spád, zóna nad dostupný průtok…), edges = délka, průtok, rychlost a spád úseků, ports = přípojky zařízení, balance = bilance přívodu a odvodu po místnostech, zones = závlahové zóny, quantities = soupis potrubí, tvarovek a zařízení, sizing = dimenzování vody, závlahy a vzduchu: podklady, návrh průměru tras (routes), tlaková ztráta a přebytek tlaku cest (paths) a tlak ventilátorů (fans), ztráty v Pa. Podklady zapisuje project.setServices {waterDemand, sizing: {water | irrigation | air: {maxMs, roughnessMm, localFactor, local, bendRatio, supply, outlet, device, sizes, source}}}: local fittings počítá místní odpory z kolen a odboček na cestě (potřebuje bendRatio = poloměr osy kolena ÷ vnitřní průměr, ostré 0,5; rozpis je v paths.local), bez něj platí násobek localFactor; skupina se nahradí celá, tlaky vody v kPa, vzduchu v Pa; hodnoty dodá uživatel, nevymýšlejte je. Průměr zapisuje route.setDiscipline {id, diameterMm, boreMm}. Průtok vzduchu je v m³/h, kapalin v l/min; flow je součet, design počítá se souběhem. Zařízení zapisují příkazy unit.save a unit.remove, potrubí route.addPath s pipe {discipline, medium, diameterMm, boreMm}. Přípojka se napojí na uzel stejného média do 300 mm. Potrubí ze skutečných dílů (kanalizace KG, odvětrání podloží): pipeRuns = sestavy, volné konce a délky, pipeParts = díly se značkou K1.3, konci, dnem a spádem, pipeFindings = nálezy spojů a spádu, střety se základy a chybějící řešení prostupů, pipeCuts = nářez, nákup a těsnění, pipeCatalog = profily spojů, výrobky a sklad. S pipes.runId jen jedna sestava. pipes.preview = kam by díly od konce on dopadly, pipes.fill = varianty dílů k cíli, pipes.split = rozložení nakreslené trasy; všechny tři nic nemění a vrátí command k předložení přes edit_project. Zapisují příkazy pipework.*. Rozměry výrobků dodá uživatel z technického listu, nevymýšlejte je; chybějící zůstane null a délka orientační. radon = odvětrání podloží: části propustné vrstvy (regions), potvrzená pole a jejich cesta k vyústění, prostupy s chybějícím detailem, odstupy, podklady, doklady a nálezy s textem; zapisují příkazy radon.*, prostup pipework.savePassage {partId, kind, stripId, solution, seal, barrier}. Napojení polí není posouzení koncentrace radonu a nesmí se tak vydávat; způsob ochrany, odstupy, údaje ventilátoru ani měření nevymýšlejte. side left a right platí při pohledu po směru skládání, výšky jsou osa v mm.',
    schema: z.strictObject({
      view: z
        .enum([
          ...['issues', 'edges', 'ports', 'balance', 'zones', 'quantities', 'sizing'],
          ...['pipeRuns', 'pipeParts', 'pipeFindings', 'pipeCuts', 'pipeCatalog', 'radon'],
        ] as const)
        .default('issues'),
      pipes: pipeQuery.optional(),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(200).default(50),
    }),
  },
  ifc_check: {
    mode: 'read',
    description:
      'Rozdíl stavby v souboru IFC (IFC4, IFC2x3) proti projektu. content = text souboru. Vrátí nové, změněné a zamčené prvky, co v souboru chybí a co se nepřenese s důvodem. S ids (nebo all) přidá příkaz building.merge s vybranými prvky a tím, co potřebují, k předložení přes edit_project. Převzetí nic nemaže a zamčené prvky nemění. Export dá export_document building.',
    schema: z.strictObject({
      content: z.string().min(1).max(5_000_000),
      ids: z.array(z.string()).optional(),
      all: z.boolean().default(false),
    }),
  },
  energy_check: {
    mode: 'read',
    description:
      'Fotovoltaika, baterie a řízení spotřeby. Bez dayId vrátí zadání a souhrn každého dne: výroba, spotřeba, odběr, přetok, nevyužitá výroba, ztráty baterie, nejvyšší odběr, podíl vlastní spotřeby, energie wallboxu a neobsloužená záloha při výpadku. S dayId přidá průběh po 15 minutách. Zadání zapisuje příkaz project.setEnergy přes edit_project; nahradí celé předchozí zadání, proto vyjděte z pole energy. Čas je sluneční, výroba z polohy Slunce a jasné oblohy, nebo 24 vlastních hodnot pvKw u dne. roof = pole panelů s mount rozložená na ploše střechy (počet, kWp, sklon, azimut 0 = jih; slots=true vrátí místa panelů, do without použij jejich anchor podle polohy, unmatched jsou nepřiřazené výjimky, staré klíče plocha:řada:sloupec jsou podporované), surfaces = plochy, na které jde panely dát. wiring = napětí stringů při cellMinC a cellMaxC, povolený počet v sérii, proudy vstupů MPPT a počet panelů ve stringech proti střeše. year = bilance roku po měsících, úspora a prostá návratnost z year.pvKwh, buyKc, sellKc a investKc. Údaje panelu, střídače, teploty, výrobu ani ceny neodhaduj, patří z katalogového listu, PVGIS a od uživatele.',
    schema: z.strictObject({ dayId: z.string().optional(), slots: z.boolean().optional() }),
  },
  earthing_check: {
    mode: 'read',
    description:
      'Uzemnění, hromosvod a ochranné pospojování. view: issues = nálezy s místem a gaps = chybějící podklady, downs = svody se spojením, zkušební svorkou a rozestupem po uzavřeném vedení, panels = hlavní rozvaděče a jejich SPD, bonds = vývody pospojování, quantities = vodiče v metrech a kusy, inputs = zadané podklady a provedení spojů (earthwork), joints = skutečné spoje s druhem, vodiči, prostředím, provedením a issues, crossings = křížení bez spojení (gapMm = svislá vzdálenost), openEnds = volné konce, bends = ohyby bez spoje (arc = doložený oblouk a o kolik mm je vodič kratší, null = platí délka lomené čáry), purchase = svorky a ochrana s baleními, cut = díly vodičů, jejich přiřazení rolím a tyčím a bilance (délky v mm). layCut = označení vodiče vrátí varianty dělení na dodávané délky; proven all = prokázané minimum dílů i kupovaných kusů, blocked = proč návrh nejde. Vybranou variantu uloží earthing.applyCut {material, joints, goal}, délky a pravidla earthing.saveStock {material, items [{kind pack = role nebo tyč, metre = na míru, rest = zbytek na skladě, mm, count, priceCzk, on}], kerfMm, minRestMm, minPieceMm, maxPieceMm, maxBendDeg, clearMm, kgPerM, bendRadiusMm = poloměr ohybu v ose podle podkladu, bendSource}, zákaz spoje earthing.setNoJoint, posun a zamčení spoje earthing.moveJoint a earthing.setJoint {nodeId, lock}. Zemnič podle pasů: strips {from axis = po ose nebo face = od vnějšího líce, insetMm, aboveMm = nad dolní hranou pasu, runId = jen jeden úsek} vrátí stripPaths, jejichž body a closed předejte do route.addPath. Křížení ve stejné výšce spojí route.joinCrossing {edgeIds}. Provedení uloží earthing.saveDetail (svorka s rozsahem clamp.profile {stripMinMm, stripMaxMm, thickMinMm, thickMaxMm, wireMinMm, wireMaxMm}, přesah lapMm, ochrana s perJoint a packSize, u pásky místo spotřeby wrap {girthMm, widthMm, overlapMm, layers}, další vrstvy layers [{name, unit, perJoint, packSize}], vodiče, prostředí), výchozí pro druh earthing.setDefault, výjimku nebo rozdělení vodiče v ohybu earthing.setJoint {nodeId, detailId, split}. rebarReview u vývodu uvádí možné střety s výztuží bednění podle řady, značky a úseku (profileKnown=false kontroluje jen osu vývodu), nejde o posouzení odstupů. leads = vývody V01… s cestou od zemniče, částmi (délka mm včetně přídavků), dvěma kótami konce, výškou, cílem a issues. Nový vývod nakreslí earthing.addLead {edgeId, x, y, endZMm nad podlahou, parts [{material, finish bare/insulated, toZMm = výška přechodu, u poslední null}], purpose, target {kind device/unit, id}}, stávající konec popíše earthing.saveLead {endNodeId} bez změny trasy. purpose spare = připravená rezerva a za připojení se nepočítá. items: sleeve a guard mají lengthMm, seal a label count. clamps = detail spoje jako na obrazovce a montážním listu: značka U1, svorky U1-A a U1-B s osou od začátku přesahu, volnými délkami ke koncům, roztečemi, mezerami, přesným přesahem mimo souběh, věty facts a rules a kóty dims; nodeId vybere jeden spoj. Přesah a polohy mění earthing.setClamps {nodeId, scope joint = jen tento spoj nebo detail = všechny se stejným provedením, lapMm, axes {A: 50}, fitted {B: false} = svorka v nákresu chybí, other true = rozdíl přesahu ponese druhý vodič (když je první zamčený), reset, pair = dvě svorky}. Délku těla dává clamp.lengthMm a výchozí osy axesMm v earthing.saveDetail; svorka se dvěma šrouby (screws) je jeden kus. rules = požadavky projektu, výrobce a normy zvlášť a matice zdrojů podle druhu spoje a prostředí; ukládá je earthing.saveRule {name, origin project | maker | norm, joints, places, lps, materials, clamp, except, param count | lapMm | gapMm | edgeMm | protectMm, value, level, on, source {document, edition, changes, article, effective, scope, author, verifiedOn}} a maže earthing.removeRule. Normové pravidlo platí až s úplným podkladem; hodnotu ani zdroj normy nevymýšlej, bez nich je výsledek neověřený. Zapsanou kontrolu spoje ukládá earthing.checkJoint {nodeId, on datum, by}; pozdější změna ji označí nálezem stale. Svorky, přesahy a spotřebu ochrany nenavrhuj, dodá je uživatel z projektu nebo od výrobce. Vodiče kreslí route.addPath s pipe {discipline: earthing, medium: electrode | airTermination | downConductor | bonding, material}, jímač, zemnicí tyč a zkušební svorku unit.save (airRod, earthRod, testJoint), hlavní přípojnici a vývody prvky GEN-MET a GEN-POSP. Připojí se k nejbližšímu uzlu vodiče do 300 mm. Podklady zapisuje project.setEarthing a nahradí celé předchozí zadání. Meze, třídu ochrany ani průřezy aplikace nenavrhuje, hodnoty zadejte jen s doloženým zdrojem. Prostupy vodičů vrátí space_check.',
    schema: z.strictObject({
      view: z
        .enum([
          'issues',
          'downs',
          'panels',
          'bonds',
          'quantities',
          'inputs',
          'joints',
          'crossings',
          'openEnds',
          'bends',
          'purchase',
          'cut',
          'leads',
          'clamps',
          'rules',
        ])
        .default('issues'),
      layCut: z.string().max(120).optional(),
      nodeId: z.string().max(80).optional(),
      strips: z
        .strictObject({
          from: z.enum(['axis', 'face']),
          insetMm: z.number().default(0),
          aboveMm: z.number().default(0),
          runId: z.string().max(80).optional(),
        })
        .optional(),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(200).default(50),
    }),
  },
  foundation_check: {
    mode: 'read',
    description:
      'Základy. section = cesta k jednomu seznamu odpovědi (materials, strips, rebar.items, blocks.layout.products, gaps) ho vrátí po stránkách offset a limit, search nechá položky s ID nebo textem; pořadí je stálé. unaligned u probe a trace = podlaží s neověřeným zarovnáním, shoda X a Y tam nic nedokazuje. algorithm a input u návrhu = verze výpočtu a otisk zadání. Obsah: zadání (foundation), výměry pasů, desky, vrstev a výkopu, řádky výkazu základů a uzemnění (materials): qty je čisté množství, buyQty k nákupu, buyFrom co ho určilo (plan = nářez, kladečský plán nebo pokládka, order = objednávka s vlastní rezervou, own a group = prořez položky a skupiny), facts jiné pohledy na totéž množství, gaps co řádku chybí; report jsou součty jen z oceněných řádků a počty neúplných. Výšky jsou v mm nad ±0. issues: noOutline = nejnižší podlaží nemá uzavřený obrys, noWalls = pas bez úseku, lostWall = pas odkazuje na smazané stěny (odebere je foundation.cleanStrip), zeroLength = úsek leží mimo délku stěny, duplicate = stěna má na stejném místě dva pasy se stejnou horní hranou, sharpJoint = roh v ostrém úhlu zůstal otevřený, uncovered = nosné stěny bez pasu (vědomě vynechané jsou ve foundation.skippedWallIds), blockHeight = výška pasu není násobkem tvarovky, overlap = pas zabírá volumeM3 stejného místa jako jiný materiál nebo etapa (otherId = pas, kterému místo patří, null = deska). Místo společné více pasům se v betonu i výkopu počítá jednou. gaps = nezadané údaje podle pohledu (part), pole a pasu. Pas uloží foundation.saveStrip (bez id nový, s id mění jen poslaná pole; topMm null = pod deskou; axes přidá úseky s vlastní osou {floorId, a, b}; formwork = které líce se bední, false = do zeminy; stage = etapa betonáže). strips[].runs jsou úseky s platnými rozměry, výškami, objemem volumeM3 a bedněním formworkM2 bez styčných ploch; segment null = celá stěna podle typu pasu. Část stěny, odsazení, přesahy a odchylku od typu zapíše foundation.saveSegment {stripId, id nebo wallId nebo axis}: fromMm a toMm od začátku stěny, kladný offsetMm vpravo ve směru osy, null = podle typu. foundation.splitSegment rozdělí úsek ve vzdálenosti atMm od jeho začátku, joinSegments spojí navazující stejné úseky, resetWall vrátí pas pod celou stěnu, removeSegment úsek odebere. Desku, vrstvy a úroveň výkopu uloží foundation.set, tam je i outline: null = vnější líc stěn, {kind: strips} = vnější líc pasů, {kind: own, polygons} v souřadnicích nejnižšího podlaží, a slab.overhangs = jiný přesah u stěny. Stranu obrysu posune foundation.moveSide {side = pořadí v sides, byMm ven}: u převzatého obrysu změní přesah u stěny, vlastní obrys posune. Neuzavřený půdorys: outlineGaps vrací volné konce ends a spojnice gaps, foundation.closeOutline {} z nich uzavře vlastní obrys a stěny nechá být. Otvory (opening), kapsy (pocket), zesílení dolů (thickening) a zvýšené části (raise) uloží foundation.saveFeature; depthMm je hloubka nebo o kolik je deska silnější, u otvoru null. cutsLayers a cutsMesh určuje uživatel, null = neurčeno a neodečítá se (featureImpact). featureOutside = část tvaru mimo desku, outlineBroken a noStripOutline = obrys nejde použít a deska se nepočítá. Výkop upřesní foundation.set dig {leftMm, rightMm = pracovní prostor vedle pasu ve směru osy, slabMm = kolem desky, sloped = stěny se mají svahovat (množství je jen pro svislé, issue slopedPit), grounds [{name, shape, levelMm}] = místní terén, pits [{name, shape, bottomMm}] = vlastní jámy}. Vrstva má nepovinné area [shape] = jen v těchto místech a zones [{name, shape, thicknessMm}] = jiná tloušťka, 0 vynechá; layers[].parts jsou místa s různou výškou, zoneOverlap = zóny se překrývají. Pas po smazané stěně převezme poslední tvar (foundation.lostWalls) příkazem foundation.adoptLostWall {id, wallId}, nebo ho přiváže k jiné stěně toWallId. Pas z tvárnic bez podrobností převede foundation.refineStrip {id, castMm = výška litého pasu pod tvárnicemi, blockWidthMm} na litý pas a ztracené bednění. Rozměry, beton a výztuž zadává uživatel z projektu statika, nenavrhuj je. Prořez mění cost.setGroupWaste (foundation). levels jsou pohledy shora dolů. Vrstvy mají grossM3, displacedM3 a čistý volumeM3. delivery u vrstvy je dovoz podle supply (basis factor, settlement, surcharge nebo direct, hustota, vůz), missing říká, co chybí. pours: parts = části betonáže s klíčem, orders = objednávky betonu s rezervou, zaokrouhlením a mixy, free = části bez objednávky. Objednávku zapíše foundation.saveOrder {name, parts, date, reservePct, extraM3, stepM3, truckM3, overrideM3 s důvodem reason}, smaže foundation.removeOrder. Přepočty, hustotu, rezervu a kapacity dodá uživatel nebo dodavatel. Síť: typ tabule uloží foundation.saveSheet (rozměry, rozteče, konce ends za krajním drátem, zbytky stock), vrstvu foundation.saveMesh {name, sheetId, edgeCoverMm, angleDeg, allowRotate, allowCuts, overlap {unit mesh = celá oka nebo mm, rule edges = mezi hranami nebo wires = mezi krajními dráty, l, w}, minCutMm, maxStack, jointShiftMm}. meshes vrací plochu areaM2, přesahy laps v mm, missing = co chybí k pokládce, check = kontrola položených dílů (missing = nepokryté místo, lap = krátký přesah, source = díl nejde vyříznout, shift = styk blízko styku jiné vrstvy) a done = pokládka je v pořádku a ve výkazu je po tabulích, jinak zůstává v m². layMesh = ID vrstvy vrátí meshProposal s variantami, dolní mezí počtu tabulí a počty pokusů search (patterns = vzory na částech plochy, layouts = rozložení dílů, packings = nářezy, checks = úplné kontroly včetně opakování); vybrané pieces uloží foundation.saveMesh {id, pieces}. Zamčené díly (locked) návrh nemění. jointAreas [polygon] = styky jen v těchto oblastech (issue area, mm mimo), prázdný seznam omezení zruší. meshes[].joins jsou navazující vrstvy ve stejné poloze; differs = jiná tabule, bez zapsaného detailu joins [{layerId, note}] není vrstva hotová. meshes[].openings jsou prostupy, kterými síť prochází (cutsMesh false), s počtem zasažených drátů wires a ručním detailem meshDetail z foundation.saveFeature. Přesahy, krytí a údaje tabulí dodá uživatel ze statiky a od výrobce, nenavrhuj je. Ztracené bednění nad pasem: typ tvárnice uloží foundation.saveBlockType {name, heightMm, widthMm, bedJointMm, headJointMm, beddingMm, pieces [{kind normal, half, end, corner nebo special, code, lengthMm, cavities, groovesL, fill, perPallet, stock}], fill {method, perM2, note, cuts, byLength}, maxPourMm}, kopii založí stejný příkaz bez id. Na pasy ho postaví foundation.addBlockWalls {typeId, rows, places [{kind: strip, stripId, runId z strips[].runs} nebo {kind: own, floorId, a, b, baseMm}]}, společnou změnu vybraných úseků zapíše foundation.saveBlockWalls {ids, rows, align axis, left nebo right, offsetMm, startExtMm, endExtMm, targetMm, concrete, stage}, odebere je foundation.removeBlockWalls {ids}. blocks.walls má výšky řad, vršek topMm, polohu líců na pasu sides, mezeru k desce slabGapMm a pro cílovou výšku target = počet celých řad, které se vejdou, a zbytek leftMm; řadu navíc ani výškový řez aplikace nepřidá. blocks.issues: lostStrip, replaces = pas je sám z tvárnic, overhang = plocha mimo podporu, slab = kolize s deskou, target, overlap. Kladečský plán je blocks.layout: lines jsou průběžné běhy, products počet celých kusů, dořezů a kusů ke koupi (bought), sources tvárnice rozřezané na díly, missing nezadaná pravidla typu, issues = gap (mezera mm), bond (posun spáry mm proti needMm), angle, mismatch, opening, fixed; blockPieces=true přidá jednotlivé kusy s polohou atMm od začátku úseku. Pravidla typu jsou laying {cuts none, marked nebo any, cutAtMm, minCutMm, kerfMm, bondMm}. Plán se počítá vždy znovu, ručně se mění ve foundation.saveBlockWalls: startJoin a endJoin (bond = provázat, butt = na tupo), openings [{name, fromMm, toMm, bottomMm, topMm}], starts [{row, lengthMm}] = první kus řady, fixed [{row, atMm, lengthMm, kind, code, turned = otočený o 180°}] = zamčené kusy. blocks.fill je výplňový beton v litrech podle položených dílů (total, rows podle výšky, walls, types, pours podle etapy a betonu); missing = díly bez doloženého údaje, tehdy součet není úplný a do objednávky betonu nejde. Spotřebu kusu drží pieces[].fill nebo dutiny, dořezy fill.cuts [{lengthMm, fill}] nebo fill.byLength=true, když výrobce dovoluje poměr délky. purchase je nákup po odečtení skladu stock: loose = celé palety a kusy, whole = jen celé palety a přebytek. tooHigh = etapa vyšší než maxPourMm typu. Na úseku: rowStages [{from, to, stage}] = etapa vybraných řad, fillFixes [{litres, note}] = oprava s důvodem. Rozměry, spáry a spotřebu výplně dodá uživatel z podkladu výrobce, nenavrhuj je. Výztuž pasů a bednění po prutech: ocel uloží foundation.saveBarType {name, diameterMm, kgPerM, source, lengthsMm = prodávané délky, kerfMm, lapMm = přesah styku, minPieceMm, stock}, položku foundation.saveBars {mark, name, typeId, targets [{kind strip, stripId, runId nebo null} nebo {kind blocks, wallId nebo null}], placing, shape, coverMm, stage, note}, mažou je foundation.removeBarType a removeBars. placing: along = podélné pruty {levels [{fromBottomMm, count}] v pasu, rows [{row, count}] v řadách bednění, startAddMm a endAddMm = prodloužení nebo zkrácení na koncích, lapZones, staggerMm}, across = kusy v polohách {perPosition, rule spacing, zones, cavities nebo manual}, lastMm je odstup poslední osy od konce úseku; corner = kusy na každý styk vybraných konstrukcí {perCorner}, single = {count}. shape: developedMm = schválený rozvin, který se už neupravuje, jinak legsMm s ref sum (součet), outer (kóty k lícům) nebo axis (k osám), radiusMm, bends, hooksMm. rebar.verticalModel obsahuje jednotlivé svislé pruty bars v mm podlaží (z0, z1 vůči ±0), vynechané skupiny omitted a překryvy těles conflicts se součtem a první polohou pro dvojici skupin. requiredMm je součet poloměrů, nikoli normový odstup. U přímé položky across bez ohybů a háků zadejte verticalStartMm vůči ±0 pouze pro svislé pruty. null ruší kontrolu. vertical.zones vrací rozdíl vůči vrchu bednění wallDeltaMm, mezeru gapMm, délku v desce insideMm a přesah aboveMm v mm, bez posouzení kotvení. rebar.items mají polohy, kusy pieces, metry metres i s přesahy, kg (null bez kgPerM) a allowed = polohy dutin společné všem řadám, moved = polohy přesunuté do nejbližších z nich; cuts je nářez podle oceli a etapy se sklady; issues: lost, anchorage = chybí ukončení, shape, lapMissing, lapPlace, minPiece, stagger, tooLong, noLength, outside, cavity, cavityData, opening, noCorner, positions = nezadané polohy. Konstrukce s položkou nemá orientační odhad rebarKgPerM (pas i bednění ho mají ve svém zadání). Průměry, krytí, rozteče, kotvení a přesahy dodá uživatel ze statiky, nenavrhuj je. probe je bod v projektových souřadnicích x,y v mm a volitelná toleranceMm pro osy tras. Vrátí půdorysné zásahy, nikoli potvrzení kolize nebo propojení. trace = ID úseku trasy (z probe.routes nebo installations) vrátí celou navázanou trasu: steps po úsecích s from a to (osa v mm nad ±0), parentId, link (node = společný uzel, place = konec jiné trasy ve stejném místě), side (down nebo up od prvního úseku), branch, fallPct = pokles ve směru sledování, offsetMm = půdorysný odskok od začátku nebo od bodu probe, levels = úrovně, slab = průchod deskou (openingId null = chybí otvor) a strips = průchod tělesem pasu; near jsou trasy, které svislicí jen procházejí a spojené nejsou. Nic se tím nezakládá. installations=true přidá spodní hranu desky (bez desky spodek podlahy) a úseky zasahující níže, včetně výšek v mm nad ±0.',
    schema: z.strictObject({
      installations: z.boolean().optional(),
      trace: z.string().max(80).optional(),
      layMesh: z.string().max(80).optional(),
      blockPieces: z.boolean().optional(),
      section: z.string().max(80).optional(),
      search: z.string().min(1).max(80).optional(),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(200).default(50),
      probe: z
        .strictObject({
          x: z.number(),
          y: z.number(),
          toleranceMm: z.number().min(0).max(1000).optional(),
        })
        .optional(),
    }),
  },
  roof_check: {
    mode: 'read',
    description:
      'Střecha: části (inputs), výměry ploch, hran, krokví a výšek (roofs), půdorysy k zakrytí (sites) a řádky výkazu (materials). Výšky jsou v mm nad ±0, délky hran v m, štít (gable) v m². Část uloží roof.save: bez id nová s outline ze sites, s id mění jen poslaná pole. eaveSide je pořadí strany outline s okapem. edges pojmenuje materiál hrany pro výkaz. issues: noPitch = chybí sklon, notRect = tvar potřebuje obdélník, outline = půdorys neodpovídá stěnám, noFloor = podlaží chybí. Sklon, skladbu a průřezy zadává uživatel z projektu, nenavrhuj je. Prořez mění cost.setGroupWaste (roof).',
    schema: z.strictObject({}),
  },
  construction_check: {
    mode: 'read',
    description:
      'Skladby konstrukcí projektu (stěna, podlaha, strop, střecha): vrstvy, zdroj, celková tloušťka, kde jsou použité (use), součinitel U samotné skladby bez tepelných mostů a materiály bez vodivosti (missingLambda), stěny se starší podobou skladby (outdatedWalls), cíle k přiřazení (targets: stěny po podlaží, druhu a tloušťce s ID, podlaží, části střechy; místnosti čti v list_geometry). Skladbu uloží construction.save a přiřadí construction.assign, obojí přes preview_edit jako příkaz; construction.remove maže nepoužitou. Převzetí z knihovny DEK: položku najdi konektorem Stavební knihovna DEK a přepiš ji sem. id = dek- a číslo položky, source = název knihovny, adresa položky a den opsání. Pořadí vrstev je od interiéru ven: stěna zevnitř, podlaha od nášlapné dolů, strop a střecha od podhledu nahoru; DEK píše stěny a střechy od exteriéru, proto je otoč. Tloušťku danou rozsahem nebo minimem nech vybrat uživatele, sám ji nevymýšlej; vrstva bez tloušťky (nátěr, kotvy) má 0. lambda jen z návrhové hodnoty položky, chybějící vynech. look je druh materiálu pro barvu a šrafu. Kontaktní zateplení obsahuje jen přidané vrstvy: na stěny ho přiřaď s role outside. Bez resize projde jen skladba stejně tlustá jako stěna; resize změní tloušťku stěny na výkresu na obě strany od osy, řekni to uživateli předem.',
    schema: z.strictObject({}),
  },
  stair_check: {
    mode: 'read',
    description:
      'Schodiště: zadání, výška stupně, 2 × výška + šířka (ruleMm), sklon, obrys, výstupní čára, výměry a řádky výkazu (materials). Uloží stair.save: bez id nové, s id mění jen poslaná pole. x a y je střed první hrany, rotationDeg směr výstupu (0 = vpravo, 90 = dolů ve výkresu), flights počty výšek v ramenech, riseMm null = do vyššího podlaží. shape: straight = přímé, quarter = lomené o 90°, half = dvě ramena o 180°. riserMm null = chybí výška. Rozměry zadává uživatel, soulad s normou aplikace neposuzuje.',
    schema: z.strictObject({}),
  },
  finish_check: {
    mode: 'read',
    description:
      'Dokončovací práce po místnostech. view: rooms = zadané povrchy (finish) a výměry místnosti v m² a metrech bez otvorů, materials = materiál a sádrokartonové příčky s prořezem, balením a množstvím k nákupu, scope = text s výměrami do poptávky (kind omezí druh prací). issues: noOutline = místnost bez obrysu, openEdge = část obrysu bez stěny, plasterLayer = omítka i ve vrstvách stěny. Povrchy nastaví příkaz finish.set {ids, finish} více místnostem najednou, null pole smaže; tileHeightMm chybí = celá stěna, tileLengthMm chybí = kolem dokola, revealMm je hloubka ostění. Názvy materiálů zadává uživatel. Prořez a balení mění cost.setGroupWaste (finish) a cost.updateItem.',
    schema: z.strictObject({
      view: z.enum(['rooms', 'materials', 'scope']).default('rooms'),
      kind: z
        .enum(['all', 'floor', 'skirting', 'base', 'tile', 'paint', 'facade', 'drywall'])
        .default('all'),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(200).default(50),
    }),
  },
  visual_check: {
    mode: 'read',
    description:
      'Vizualizace stavby bez ovládání obrazovky. view: surfaces = plochy scény s materiálem, odkud ho mají (from: face = líc stěny, roof = jedna střecha, room = místnost, type = typ plochy, null = výchozí barva), target pro příkaz visual.assign a areaM2 obrazu; faces = líce stěn s čistou plochou bez otvorů a ostění (roomId null = fasáda) a výrobkem; materials = materiály, přiřazení a jejich textury; models = vlastní 3D modely s rozměry v mm, zdrojem, licencí, chybějícími přílohami a kusy, které je používají; views = uložené kamery a porovnání stínů; scene = revize, rozměry a počet trojúhelníků; sun = poloha Slunce pro at (ISO s pásmem) nebo date a time v místním čase stavby. Sun vrací i vstupy setup, sample = údaje nahrazené ukázkou, note gap a twice u změny času, direction je směr ke Slunci v osách x doprava, y nahoru, z dolů po výkresu a shadowMm délka stínu tyče poleMm na rovině; nejde o posouzení oslunění. Materiál je jen vzhled a výkaz nemění, výkaz mění product ve visual.assign. Dopad na cenu před uložením vrací preview_edit v impact.purchase. Poloha a sever: visual.setPlace.',
    schema: z.strictObject({
      view: z
        .enum(['surfaces', 'faces', 'materials', 'models', 'views', 'scene', 'sun'])
        .default('surfaces'),
      at: z.iso.datetime({ offset: true }).optional(),
      date: z.iso.date().optional(),
      time: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional(),
      poleMm: z.number().positive().max(1_000_000).default(2000),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(200).default(50),
    }),
  },
  walk_check: {
    mode: 'read',
    description:
      'Průchod stavbou bez obrazovky, souřadnice projektu v mm (x, y výkresu po umístění podlaží, feetMm = výška chodidel nad ±0). view: path = chůze z from (chybí = před vchodem) přes body points po přímkách; open = ID otevřených dveří, ostatní jsou zavřené; reached = došel, stopped = číslo bodu a překážka (wall, closed, equipment, stair, object, step = schod nad 350 mm, drop = propad nad 350 mm) se sourceId. doors = dveře a okna ke dveřím s polohou. cameras = uložené kamery ležící po změně stavby uvnitř konstrukce (inside) a nejbližší volné místo (safe). Nic neukládá.',
    schema: z.strictObject({
      view: z.enum(['path', 'doors', 'cameras']).default('path'),
      from: z.strictObject({ x: z.number(), y: z.number(), feetMm: z.number() }).optional(),
      points: z
        .array(z.strictObject({ x: z.number(), y: z.number() }))
        .max(100)
        .default([]),
      open: z.array(id).max(200).default([]),
    }),
  },
  hidden_lines: {
    mode: 'read',
    description:
      'Rozvody a výztuž ukryté v konstrukcích, souřadnice projektu v mm a výšky osy nad ±0. view: summary = počet, délka a kolize po vrstvách (layer) a co nemá prostorový tvar (unsupported). parts = úseky: kind route/pipe/cable/bar, sourceId = úsek trasy, díl sestavy, prvek kabelu nebo skupina prutů, state confirmed = zamčeno, planned = zakresleno, estimate = odhad, quantity = odkud je množství ve výkazu, conflict = kolize. branchOf = key dílu, vrátí jen díly spojené uzly a spoji; stejné místo v jiné výšce nespojuje. Zobrazení množství nemění.',
    schema: z.strictObject({
      view: z.enum(['summary', 'parts']).default('summary'),
      layer: z.enum(HIDDEN_LAYERS).optional(),
      branchOf: z.string().max(200).optional(),
      conflicts: z.boolean().default(false),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(200).default(50),
    }),
  },
  presentation: {
    mode: 'read',
    description:
      'Prezentace domu po snímcích, od kreslení půdorysu po rozsvícený dům. Nic neukládá a projekt nemění. view: scenes = nastavení, rozměr, počet snímků, revize a začátky scén. frame = jeden snímek index (0 až total − 1): scéna, kamera v mm projektu (fovDeg 0 = rovnoběžné promítání), okamžik Slunce utc, svítidla lamps 0 až 1, grow = podíl výšky domu, built = poslední hotový krok stavby, titulek; svg true přidá kresbu snímku jako SVG, dům v ní není. setting zkusí jiné nastavení bez uložení. Uloží ho příkaz visual.savePresentation { presentation | null } přes preview_edit: scenes { id, kind plan/sheets/rise/build/orbit/walk/dusk, seconds, title }, format 16:9 nebo 9:16, size 720 nebo 1080, fps 24/25/30, anonymous = bez názvu, adresy a jmen místností, at = UTC okamžik denních scén nebo null. walk jde po uložených pohledech z procházky, jinak po největších místnostech. Soubor MP4 vytváří okno Prezentace. Snímek domu dá export_document image s uloženým pohledem ve stejné kameře.',
    schema: z.strictObject({
      view: z.enum(['scenes', 'frame']).default('scenes'),
      index: z.int().nonnegative().default(0),
      svg: z.boolean().default(false),
      setting: presentationSchema.optional(),
    }),
  },
  build_timeline: {
    mode: 'read',
    description:
      'Stavba v čase: kroky od terénu po dokončení, co v kterém vznikne a co zkontrolovat před zakrytím. Nic neukládá, součet total je v každém okamžiku stejný. at = okamžik: step = po dokončení kroku s pořadím index (−1 = před začátkem), day = konec dne podle termínů, actual = jen kroky označené za hotové. Bez at jen přehled. built = hotové kroky, current = probíhající nebo poslední hotový, check = kroky, které další zakryje, undated = bez termínu, nikdy se neberou za hotové. state documented = hotovo se zápisem v deníku, done = označeno bez zápisu, active, planned, undated. amount a total: pieces ks, lengthM m, volumeM3 m³. unassigned = prvky mimo kroky. conflicts = termíny proti pořadí. Termíny a stav se vrátí jen se souhlasem k deníku (schedule true). Mění příkaz build.savePlan { plan: { steps, moves } | null } přes preview_edit, null vrátí výchozí; termíny patří etapám.',
    schema: z.strictObject({
      at: z
        .discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('step'), index: z.int().min(-1).max(59) }),
          z.strictObject({ kind: z.literal('day'), day: z.iso.date() }),
          z.strictObject({ kind: z.literal('actual') }),
        ])
        .optional(),
    }),
  },
  equipment_check: {
    mode: 'read',
    description:
      'Vybavení a nábytek. view: issues = nálezy, nic neposouvají: overlap = překryv dvou kusů, wall = zásah do stěny, door = kus v dráze dveří, zone = zásah do zóny vany nebo sprchy, socket = kus zakrývá zásuvku; otherId = druhý prvek, shape = model (obrys modelu) nebo box (jen obálka, skutečný tvar může být menší), heightUnknown = chybí výška, proto se počítá celý prostor nad podlahou. items = kusy s místností, obrysem v mm podlaží a tvarem. Souřadnice x, y jsou levý horní roh obálky v mm, baseMm pata a elevationMm horní hrana nad podlahou. Mění příkazy equipment.save, move (ids, dx, dy), turn, mirror, group (group null zruší sestavu), link (linkedIds spojí kus se zařízením, prvkem nebo zásuvkou) a remove přes preview_edit. Do nákupu jde jen kus s výrobkem product.',
    schema: z.strictObject({
      view: z.enum(['issues', 'items']).default('issues'),
      floorId: z.string().max(40).optional(),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(200).default(50),
    }),
  },
  drawing_set: {
    mode: 'read',
    description:
      'Sada stavebních výkresů odvozená z návrhu (A101 půdorysy, střecha, A201 řezy, A301 pohledy, A401 výpis oken a dveří). view: sheets = listy s měřítkem, stavem proti poslední revizi a otiskem, warnings = co chybí nebo se nevejde, orphans = poznámky bez prvku; schedule = skupiny stejných otvorů s počtem a značkami; hits = kde na listu (sheet, mm papíru) je který prvek projektu; inputs = formát, měřítko (null = automaticky), razítko, řezy, poznámky, revize; issue = příkaz drawing.issue připravený pro preview_edit, project-only změna bez odeslání souboru. Řez přes otvor: through = ID otvoru vrátí body a, b pro drawing.saveSection. Soubor vytvoří export_document s document drawings.',
    schema: z.strictObject({
      view: z.enum(['sheets', 'schedule', 'hits', 'inputs', 'issue', 'section']).default('sheets'),
      sheet: z.string().max(12).optional(),
      through: id.optional(),
      note: z.string().trim().max(200).default(''),
      ...paging,
    }),
  },
  plot_check: {
    mode: 'read',
    description:
      'Pozemek a terén, souřadnice v mm projektu a výšky vůči ±0. view: report = plocha pozemku, areas = plochy po odečtení domu, výřezů a zpevněných ploch (projectedM2 v průmětu, slopedM2 po svahu nebo null, když terén plochu celou nepokrývá, coveredPct = podíl na terénu, layers = objem vrstev z průmětu a svislé tloušťky), earth = výkop a násyp mezi stávajícím a navrženým terénem mimo dům, profiles = sklony úseků v % ve směru trasy, thresholdMm = o kolik je práh výš než konec trasy, steps = body, kde trasa nesedí s terénem, objects = pata objektů, issues = nejednoznačný terén; inputs = zadané hodnoty; terrain = trojúhelníky terénu state po stránkách a výška v bodě at (null mimo zadané body). Mění příkazy plot.setBoundary, plot.save a plot.remove přes preview_edit. Hranici ze souřadnic S-JTSK (points: y, x v metrech) nakreslí georef.setBoundary, georef.setPlace posadí dům na zeměpisné místo a georef.moveHouse ho posune a natočí po pozemku; poloha na mapě je soukromá, čte ji read_private_section se sekcí georef (počátek projektu v S-JTSK a azimut horního okraje výkresu). Do nákupu jde jen plocha a objekt s výrobkem product.',
    schema: z.strictObject({
      view: z.enum(['report', 'inputs', 'terrain']).default('report'),
      state: z.enum(['existing', 'designed', 'surface']).default('surface'),
      at: z.strictObject({ x: z.number(), y: z.number() }).optional(),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(200).default(50),
    }),
  },
  heat_check: {
    mode: 'read',
    description:
      'Tepelné ztráty, podlahové vytápění, radiátory a zdroj tepla. view: rooms = ztráta místností prostupem a větráním po konstrukcích, inputs = zadané hodnoty a klíče konstrukcí bez U, floor = rozteče, okruhy, průtoky, tlakové ztráty a přiškrcení na rozdělovačích, radiators = výkon radiátorů při teplotách soustavy, průtok a pokrytí ztráty místností, source = výkon zdroje proti ztrátě, teplota bivalence, roční potřeba tepla a energie, zásobník a akumulace, proposal = návrh roztečí, rozdělovačů a typů radiátorů tam, kde zadání chybí, jako příkazy heat.setRoom a unit.save k předložení přes edit_project. Hodnoty zadávají příkazy project.setHeat (U s uvedeným zdrojem, teploty, tabulka výkonů výrobce, materials = vodivosti s doloženým zdrojem podle názvu, assemblies = skladby vrstev od interiéru, ze kterých se U spočítá, když není zadané ručně; radiators = teploty a typy z katalogu, source = zdroj tepla; příkaz nahrazuje celé nastavení) a heat.setRoom. Chybějící vstup dá null a issues, nic se nedoplňuje. Rozdělovač, radiátor a zdroj jsou zařízení unit.save kind manifold, radiator (radiator = název typu) a heatSource.',
    schema: z.strictObject({
      view: z
        .enum(['rooms', 'inputs', 'floor', 'radiators', 'source', 'proposal'])
        .default('rooms'),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(200).default(50),
    }),
  },
  masonry_order: {
    mode: 'read',
    description:
      'Objednávka zdiva po druzích tvárnic pro celou stavbu: celé kusy, dořezy, tvárnice na dořezy, úspora sdílením dořezů mezi stěnami, rezerva, palety, odpad a pomocný materiál (lepidlo, malta, beton, U profily, věncovky, výztuž, třmínky, kotvy, vruty). Údaje výrobce a projektu mění příkaz project.setMasonrySpec s key z odpovědi jako block. Co není zadané, se nepočítá. cuts vypíše rozdělení dořezů. rings obsahuje průběžné věnce, beton v m³, boční bednění v m², metry podélné výztuže, třmínků a rohových prutů. Rohy se počítají jednou u širšího zdiva. cornerBars je počet na roh, cornerLengthMm rozvinutá délka kusu a cornerDiameterMm průměr.',
    schema: z.strictObject({ cuts: z.boolean().optional() }),
  },
  ets_handover: {
    mode: 'read',
    description:
      'Co po importu skupinových adres zbývá nastavit v ETS ručně: u každého přístroje adresy komunikačních objektů (první je vysílací), klávesy, hodnoty scén, zpoždění a časové programy. Výrobky, aplikační programy a jejich parametry návrh neurčuje.',
    schema: z.strictObject(paging),
  },
  simulate_knx: {
    mode: 'read',
    description:
      'Simulace ovládání KNX nad návrhem, bez zásahu do zařízení a bez uložení. Bez events vrátí ovladače (links s ID vazeb) a programy. events se přehrají od začátku: press {linkId}, sensor {deviceId, on}, schedule {functionId}, elapse (doběhnou žaluzie a zpožděná vypnutí). Každý krok ukáže telegramy tlačítko → adresa → aktor → spotřebič, stavy zpět a potíže. withoutStatus jsou prvky, jejichž aktor stav neposílá. Výsledek má i rooms = světlo v místnostech (averageLux přímého světla, watts, lumens, lights) a blinds = poloha žaluzií u oken.',
    schema: z.strictObject({
      events: z
        .array(
          z.discriminatedUnion('kind', [
            z.strictObject({ kind: z.literal('press'), linkId: id }),
            z.strictObject({ kind: z.literal('sensor'), deviceId: id, on: z.boolean() }),
            z.strictObject({ kind: z.literal('schedule'), functionId: id }),
            z.strictObject({ kind: z.literal('elapse') }),
          ]),
        )
        .max(50)
        .default([]),
      withoutStatus: z.array(id).max(200).default([]),
    }),
  },
  knx_functions: {
    mode: 'read',
    description:
      'Centrální povely, sady scén, zpožděné vypnutí a časové programy KNX s adresou, ovládanými prvky (members) a nálezy (issues). Zapisuje preview_edit příkazy knxFunction.set {id?, data, locked?} a knxFunction.remove. data podle kind: central {name, scope, role, except}, scenes {name, scope, scenes: [{number 1–64, name, states: [{deviceId, role, value}]}]}, offDelay {deviceId, seconds}, schedule {name, days 1 = pondělí, at, functionId, value; u scén číslo scény}. Hodnoty: spínání a žaluzie nahoru/dolů 0/1, jas, poloha a lamely 0–100 %, teplota bílé v K, barva #rrggbb nebo #rrggbbww. Adresy doplní preview_room_templates. Klávesa volá funkci příkazem controlLink.add s target {kind: function, functionId}.',
    schema: z.strictObject({}),
  },
  knx_participants: {
    mode: 'read',
    description:
      'Účastníci KNX: poloha ve sběrnici (physical, position na kabelu od rozvaděče; null = mimo linii), povely kláves a čidel (key, long, action, output = kanál aktoru, controls = ovládané prvky, address, status = adresa zpětné vazby, reaction = co se stane podle stavu) a obsluhované výstupy. issues: noKey, noTarget (prvek není na výstupu KNX), unsupported (cíl povel neumí), noAddress, noStatus (přepíná bez zpětné vazby). S id jeden přístroj. Fyzickou adresu mění preview_edit příkaz busMember.set {member, lineId, index}, pořadí busLine.setOrder, povel controlLink.key a adresu groupAddress.set.',
    schema: z.strictObject({ id: id.optional(), ...paging }),
  },
  export_ets: {
    mode: 'read',
    description:
      'Skupinové adresy KNX pro ETS jako CSV nebo XML, stejný soubor jako v aplikaci. Přenáší adresy, názvy, skupiny, datové typy a popis stisků. Přístroje, fyzické adresy, vazby na objekty a parametry nepřenáší, vypíše je ets_handover.',
    schema: z.strictObject({ format: z.enum(['csv', 'xml']) }),
  },
  power_report: {
    mode: 'read',
    description:
      'Bilance LED zdrojů a PoE, volitelně zatížení kanálů aktoru. strips přidá pásky: délku proti nejvyšší délce od napájení, úbytek na dráze, jas po délce, montážní díly a dělení rolí a profilů. Údaje výrobce mění příkaz project.setStripSpec, chybějící jsou v gaps a neodhadují se. led.feed both je napájení z obou konců, led.profile {stickM, diffuser} a led.connectors přidají díly do výkazu.',
    schema: z.strictObject({ panelDeviceId: id.optional(), strips: z.boolean().optional() }),
  },
  simulate_lighting: {
    mode: 'read',
    description:
      'Orientační osvětlení místnosti. ID z list_geometry. reflections přičte odrazy od ploch a vybavení, daylight vrátí činitel denní osvětlenosti v % (zatažená obloha CIE, bez zástavby). Předpoklady ploch jsou v assumptions, mění je room lighting. Křivku IES nebo LDT vybírá uživatel v aplikaci, u světla ji určuje light.photometryId, up svítí ke stropu, diffuserPct je propustnost krytu. Volitelné levelPct pro skupinu, warmPct a coolPct pro společné CCT výstupy. Výchozí jas 100 %. Simulace se neukládá. stripGroups jsou LED pásky, které svítí společně: state shared = jeden kanál, conflict = různé kanály, missing = části chybí přívod, none = bez přívodu; others a overlaps jsou pásky mimo skupinu na stejných kanálech. sceneId použije uloženou scénu místnosti místo settings (zapisuje se jako room lightScenes). uniformity je U₀ bez okrajového pásma borderMm. S reflections vrátí i ugr ve výšce očí eyeMm; bez svítící plochy ze souboru IES nebo LDT je null. yearly je roční spotřeba všech scén místnosti. Meze výkonu a barvu světla má light: limitW, channelLimitW [teplý, studený] ve stejné jednotce jako watts, colorK, warmK, coolK; limited = mez teď ubírá svit.',
    schema: z.strictObject({
      roomId: id,
      reflections: z.boolean().optional(),
      daylight: z.boolean().optional(),
      sceneId: id.optional(),
      borderMm: z.number().nonnegative().max(5000).optional(),
      eyeMm: z.number().positive().max(5000).optional(),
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
