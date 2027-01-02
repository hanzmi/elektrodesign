import { DEFAULT_PLACEMENT, SCHEMA_VERSION } from '@ed/core';
import { EdcError } from './errors';

type Raw = Record<string, unknown>;
type Migration = (raw: Raw) => Raw;

/**
 * Migrace mezi verzemi schématu: klíč = výchozí verze, výsledek je o jednu vyšší.
 * Každá migrace musí mít test s fixture v /fixtures/edc.
 */
export const migrations: Readonly<Record<number, Migration>> = {
  /**
   * v0 (prototypová verze): `version`, `title`, podlaží jako pole bez origin/locked.
   * v1: `schemaVersion`, `name`, podlaží jako mapa podle ID + `floorOrder`, nastavení sítě.
   */
  0: (raw) => {
    const floors = Array.isArray(raw['floors']) ? (raw['floors'] as Raw[]) : [];
    return {
      id: raw['id'],
      schemaVersion: 1,
      name: raw['title'] ?? '',
      rulesProfile: 'CZ-2026-12',
      network: 'TN-C-S',
      voltageV: 230,
      mainBreakerA: null,
      floors: Object.fromEntries(
        floors.map((f) => [
          f['id'],
          {
            id: f['id'],
            origin: 'manual',
            locked: false,
            name: f['name'] ?? '',
            elevationMm: f['elevationMm'] ?? 0,
            clearHeightMm: f['clearHeightMm'] ?? 2600,
          },
        ]),
      ),
      floorOrder: floors.map((f) => f['id']),
    };
  },
  /** v1 → v2: podlaží dostanou podklad a umístění, projekt kolekce půdorysu (M1). */
  1: (raw) => {
    const floors = (raw['floors'] ?? {}) as Record<string, Raw>;
    return {
      ...raw,
      schemaVersion: 2,
      floors: Object.fromEntries(
        Object.entries(floors).map(([key, f]) => [
          key,
          { ...f, underlay: null, placement: { offsetMm: { x: 0, y: 0 }, rotationDeg: 0 } },
        ]),
      ),
      wallNodes: {},
      walls: {},
      openings: {},
      rooms: {},
    };
  },
  /**
   * v2 → v3: otvory dostanou dělení na dílce; HST a PSK výchozí posuvný + fixní dílec napůl
   * a stranu posuvné roviny (`swing.side`, výchozí vlevo od osy stěny).
   */
  2: (raw) => {
    const openings = (raw['openings'] ?? {}) as Record<string, Raw>;
    const sliding = (kind: unknown) => kind === 'liftSlide' || kind === 'tiltSlide';
    return {
      ...raw,
      schemaVersion: 3,
      openings: Object.fromEntries(
        Object.entries(openings).map(([key, o]) => [
          key,
          {
            ...o,
            swing: sliding(o['kind'])
              ? (o['swing'] ?? { hinge: 'start', side: 'left' })
              : o['swing'],
            panels: sliding(o['kind'])
              ? [
                  { share: 0.5, slide: 'end' },
                  { share: 0.5, slide: null },
                ]
              : null,
          },
        ]),
      ),
    };
  },
  /** v3 → v4: projekt dostane kopie importních profilů (M1b). */
  3: (raw) => ({ ...raw, schemaVersion: 4, importProfiles: [] }),
  /**
   * v4 → v5 (M1c): stav kontroly návrhu (`review`) u stěn, otvorů a místností; místnosti
   * dostanou i jistotu a důvod. Starší entity nevznikly kontrolovaným návrhem → `review: null`.
   */
  4: (raw) => {
    const withReview = (coll: unknown, extra: Record<string, unknown> = {}) =>
      Object.fromEntries(
        Object.entries((coll ?? {}) as Record<string, Record<string, unknown>>).map(([k, e]) => [
          k,
          { ...extra, ...e, review: null },
        ]),
      );
    return {
      ...raw,
      schemaVersion: 5,
      walls: withReview(raw['walls']),
      openings: withReview(raw['openings']),
      rooms: withReview(raw['rooms'], { confidence: null, reason: null }),
    };
  },
  /** v5 → v6: prvky, rámečky, vlastní katalogové položky a výchozí montážní hodnoty (M2). */
  5: (raw) => ({
    ...raw,
    schemaVersion: 6,
    devices: {},
    assemblies: {},
    catalogItems: [],
    placementDefaults: structuredClone(DEFAULT_PLACEMENT),
  }),
  /** v6 → v7 (M3): rozvaděče, přístroje, připojení prvků a ovládací vazby. */
  6: (raw) => ({
    ...raw,
    schemaVersion: 7,
    panels: {},
    panelDevices: {},
    connections: {},
    controlLinks: {},
  }),
  /**
   * v7 → v8 (M3b): instalační režim, přepisy pravidel, obvody s fází, KNX linie a skupinové
   * adresy. Adresa se z vazby přesouvá do `GroupAddress` (v M3a byla vždy null).
   */
  7: (raw) => {
    const map = (v: unknown, f: (e: Raw) => Raw) =>
      Object.fromEntries(
        Object.entries((v ?? {}) as Record<string, Raw>).map(([k, e]) => [k, f(e)]),
      );
    return {
      ...raw,
      schemaVersion: 8,
      devices: map(raw['devices'], (d) => ({ ...d, installMode: null })),
      panels: map(raw['panels'], (p) => ({ ...p, floorIds: null })),
      panelDevices: map(raw['panelDevices'], (p) => ({ ...p, busCurrentMa: null })),
      controlLinks: map(raw['controlLinks'], ({ groupAddress: _ga, ...l }) => l),
      installMode: 'classic',
      rulesOverrides: {},
      groupAddressScheme: 'functionFloor',
      circuits: {},
      busLines: {},
      busMembers: {},
      groupAddresses: {},
    };
  },
  /** v8 → v9 (M4): kabelové trasy, stoupačky, rozhodnutí o kabelech, rezervy a váhy vedení. */
  8: (raw) => ({
    ...raw,
    schemaVersion: 9,
    routeNodes: {},
    routeEdges: {},
    cables: {},
    cableReserves: { boxMm: null, panelMm: null },
    routingWeights: {},
  }),
  /**
   * v10: pojmenované trasy (T1, S1…). Hrany stejného uložení spojené uzly tvoří jednu trasu
   * (ID trasy = nejmenší ID její hrany), každá stoupačka svou; průchozí uzly kabelů se převedou na
   * trasu nejmenší hrany v uzlu.
   */
  9: (raw) => {
    type E = { id: string; a: string; b: string; laying: string; origin: string } & Raw;
    const edges = Object.values((raw['routeEdges'] ?? {}) as Record<string, E>).sort((x, y) =>
      x.id < y.id ? -1 : x.id > y.id ? 1 : 0,
    );
    const parent = new Map<string, string>(edges.map((e) => [e.id, e.id]));
    const find = (x: string): string => {
      const p = parent.get(x)!;
      if (p === x) return x;
      const r = find(p);
      parent.set(x, r);
      return r;
    };
    const atNode = new Map<string, E[]>();
    for (const e of edges) for (const n of [e.a, e.b]) atNode.set(n, [...(atNode.get(n) ?? []), e]);
    for (const list of atNode.values())
      for (const e of list)
        for (const f of list) {
          if (e === f || e.laying === 'riser' || e.laying !== f.laying) continue;
          const [x, y] = [find(e.id), find(f.id)];
          if (x !== y) parent.set(x < y ? y : x, x < y ? x : y);
        }
    const routes: Record<string, Raw> = {};
    const count = { T: 0, S: 0 };
    const routeEdges: Record<string, Raw> = {};
    for (const e of edges) {
      const rid = find(e.id);
      if (!routes[rid]) {
        const prefix = e.laying === 'riser' ? 'S' : 'T';
        count[prefix] += 1;
        routes[rid] = {
          id: rid,
          origin: e.origin,
          locked: false,
          label: `${prefix}${count[prefix]}`,
        };
      }
      routeEdges[e.id] = { ...e, routeId: rid };
    }
    const cables: Record<string, Raw> = {};
    for (const [k, c] of Object.entries((raw['cables'] ?? {}) as Record<string, Raw>)) {
      const { waypoints, ...rest } = c as Raw & { waypoints?: string[] };
      const via: string[] = [];
      for (const w of waypoints ?? []) {
        const e = atNode.get(w)?.[0];
        const r = e ? find(e.id) : null;
        if (r && via.at(-1) !== r) via.push(r);
      }
      cables[k] = { ...rest, viaRoutes: via };
    }
    return { ...raw, schemaVersion: 10, routes, routeEdges, cables };
  },
  /** v11: ruční pořadí řetězu kabelu linie KNX (M4b); stávající linie zůstávají automaticky. */
  10: (raw) => ({
    ...raw,
    schemaVersion: 11,
    busLines: Object.fromEntries(
      Object.entries((raw['busLines'] ?? {}) as Record<string, Raw>).map(([k, l]) => [
        k,
        { ...l, order: null },
      ]),
    ),
  }),
  /** v12: body zalomení volného vodiče (M4b); stávající vodiče jsou bez zalomení. */
  11: (raw) => ({
    ...raw,
    schemaVersion: 12,
    cables: Object.fromEntries(
      Object.entries((raw['cables'] ?? {}) as Record<string, Raw>).map(([k, c]) => [
        k,
        { ...c, bends: [] },
      ]),
    ),
  }),
  /** v14: fáze přístroje v rozvaděči (nezadané). */
  13: (raw) => ({
    ...raw,
    schemaVersion: 14,
    panelDevices: Object.fromEntries(
      Object.entries((raw['panelDevices'] ?? {}) as Record<string, Raw>).map(([k, d]) => [
        k,
        { ...d, phases: null },
      ]),
    ),
  }),
  /** v30: zabezpečení (EZS); stávající projekty žádné nemají. */
  29: (raw) => ({
    ...raw,
    schemaVersion: 30,
    alarmUnits: {},
    alarmPartitions: {},
    alarmZones: {},
    alarmLinks: {},
  }),
  /** v29: VLAN a adresy; stávající projekty žádné nemají. */
  28: (raw) => ({ ...raw, schemaVersion: 29, vlans: {}, netAddresses: {} }),
  /** v28: propojení aktivních přístrojů racků; stávající projekty žádné nemají. */
  27: (raw) => ({ ...raw, schemaVersion: 28, rackLinks: {} }),
  /** v27: nabídky dodavatelů; ostatní údaje rozpočtu jsou nepovinné. */
  26: (raw) => ({ ...raw, schemaVersion: 27, offers: {} }),
  // v26: volitelný odkaz na katalogový model DIN. Starší ruční přístroje zůstanou bez odkazu.
  25: (raw) => ({ ...raw, schemaVersion: 26 }),
  /**
   * v25: žaluziový aktor má jistič u každého kanálu (`channelSupplies` jako pole podle kanálů);
   * skupiny od kanálu se rozepíšou na kanály. Elektronika se napájí vždy z jističe aktoru.
   */
  24: (raw) =>
    raw['panelDevices'] === undefined
      ? { ...raw, schemaVersion: 25 }
      : {
          ...raw,
          schemaVersion: 25,
          panelDevices: Object.fromEntries(
            Object.entries((raw['panelDevices'] ?? {}) as Record<string, Raw>).map(([k, d]) => {
              const { channelSupplies: groups, ...rest } = d;
              delete rest['mainsPowered'];
              if (!Array.isArray(groups) || !groups.every((g) => g && typeof g === 'object'))
                return [k, groups === undefined ? rest : { ...rest, channelSupplies: groups }];
              const count = typeof d['channels'] === 'number' ? d['channels'] : 0;
              const per = Array.from({ length: count }, (_, i) => {
                let s: unknown = null;
                for (const g of groups as Raw[])
                  if (typeof g['fromChannel'] === 'number' && g['fromChannel'] <= i + 1)
                    s = g['supplyId'] ?? null;
                return s;
              });
              while (per.length && per[per.length - 1] === null) per.pop();
              return [k, per.length ? { ...rest, channelSupplies: per } : rest];
            }),
          ),
        },
  /** v24: další přístroje rozvaděče (230/400 V a KNX); dosavadní platí dál. */
  23: (raw) => ({ ...raw, schemaVersion: 24 }),
  /** v23: další druhy kanálů KNX aktoru; dosavadní hodnoty platí dál. */
  22: (raw) => ({ ...raw, schemaVersion: 23 }),
  /** v22: svorky spínačů řazení 5, 6 a 7 (nepovinné údaje); dosavadní vazby je nemají. */
  21: (raw) => ({ ...raw, schemaVersion: 22 }),
  /**
   * v21 (slaboproud S2): kabely mají port (stávající 0), trasy pro obojí bez zadaného oddělení,
   * racky, přístroje racků, propojení portů a nastavení slaboproudu.
   */
  20: (raw) => ({
    ...raw,
    schemaVersion: 21,
    cables: Object.fromEntries(
      Object.entries((raw['cables'] ?? {}) as Record<string, Raw>).map(([k, c]) => [
        k,
        { ...c, port: 0 },
      ]),
    ),
    routes: Object.fromEntries(
      Object.entries((raw['routes'] ?? {}) as Record<string, Raw>).map(([k, r]) => [
        k,
        { ...r, discipline: 'all', lvSeparation: null },
      ]),
    ),
    racks: {},
    rackDevices: {},
    portLinks: {},
    lowVoltage: { rackAssignment: 'perFloor', dataCableType: null, coaxCableType: null },
  }),
  19: (raw) => ({ ...raw, schemaVersion: 20 }),
  18: (raw) => ({ ...raw, schemaVersion: 19, equipment: {} }),
  17: (raw) => ({ ...raw, schemaVersion: 18 }),
  16: (raw) => ({ ...raw, schemaVersion: 17, protectionZones: {} }),
  /** v16: popisky obvodů z výkresu elektroinstalace (M7b); zatím žádné. */
  15: (raw) => ({ ...raw, schemaVersion: 16, circuitLabels: {} }),
  /**
   * v15: údaje z výkresu rozvaděče (M7a) – popis, vypínací schopnost, kabel a poznámka přístroje,
   * stav kontroly importu; rozměry, krytí, max. proud, moduly navíc a poznámky k rezervě skříně.
   */
  14: (raw) => ({
    ...raw,
    schemaVersion: 15,
    panels: Object.fromEntries(
      Object.entries((raw['panels'] ?? {}) as Record<string, Raw>).map(([k, p]) => [
        k,
        {
          ...p,
          enclosure: {
            ...(p['enclosure'] as Raw),
            dimensionsMm: null,
            ip: null,
            maxCurrentA: null,
            modulesExtra: null,
            reserveNotes: [],
          },
        },
      ]),
    ),
    panelDevices: Object.fromEntries(
      Object.entries((raw['panelDevices'] ?? {}) as Record<string, Raw>).map(([k, d]) => [
        k,
        {
          ...d,
          description: null,
          breakingKa: null,
          feederCable: null,
          note: null,
          confidence: null,
          reason: null,
          review: null,
        },
      ]),
    ),
  }),
  /** v13: skříň rozvaděče, přívod z vývodu nadřazeného, šířka a poloha přístrojů (M5). */
  12: (raw) => ({
    ...raw,
    schemaVersion: 13,
    panels: Object.fromEntries(
      Object.entries((raw['panels'] ?? {}) as Record<string, Raw>).map(([k, p]) => [
        k,
        {
          ...p,
          feedDeviceId: null,
          enclosure: {
            rows: null,
            modulesPerRow: null,
            mounting: null,
            reservePct: null,
            manufacturer: null,
            type: null,
          },
        },
      ]),
    ),
    panelDevices: Object.fromEntries(
      Object.entries((raw['panelDevices'] ?? {}) as Record<string, Raw>).map(([k, d]) => [
        k,
        { ...d, modules: null, slot: null },
      ]),
    ),
  }),
  /** v31: uložené schéma adres dostane oblast barev světel na první volné hlavní skupině. */
  30: (raw) => {
    const scheme = raw['knxScheme'] as
      | { central: { main: number }; areas: Record<string, { main: number }>; roles: Raw }
      | undefined;
    if (!scheme) return { ...raw, schemaVersion: 31 };
    const used = new Set([
      scheme.central.main,
      ...Object.values(scheme.areas).map((a) => a.main),
      ...Object.values((raw['groupAddresses'] ?? {}) as Record<string, { address: string }>).map(
        (g) => Number(g.address.split('/')[0]),
      ),
    ]);
    const order = [5, ...Array.from({ length: 32 }, (_, i) => i)];
    const taken = new Set([scheme.central, ...Object.values(scheme.areas)].map((a) => a.main));
    const main = order.find((n) => !used.has(n)) ?? order.find((n) => !taken.has(n))!;
    const role = (middle: number, dpt: string, name: string) => ({ middle, dpt, name });
    return {
      ...raw,
      schemaVersion: 31,
      knxScheme: {
        ...scheme,
        areas: { ...scheme.areas, colour: { main, name: 'Barvy světel' } },
        roles: {
          ...scheme.roles,
          'colour.rgb': role(0, '232.600', 'barva RGB'),
          'colour.rgbStatus': role(1, '232.600', 'stav barvy RGB'),
          'colour.rgbw': role(2, '251.600', 'barva RGBW'),
          'colour.rgbwStatus': role(3, '251.600', 'stav barvy RGBW'),
        },
      },
    };
  },
  /** v32: centrální povely, scény a časování KNX. */
  31: (raw) => ({ ...raw, schemaVersion: 32, knxFunctions: {} }),
  /** v33: křivky svítivosti, předpoklady osvětlení místnosti a výška vybavení. */
  32: (raw) => ({ ...raw, schemaVersion: 33, photometries: {} }),
  /** v34: světelné scény místnosti. */
  33: (raw) => ({ ...raw, schemaVersion: 34 }),
  /** v35: údaje výrobce k LED páskům, napájení z obou konců a profily. */
  34: (raw) => ({ ...raw, schemaVersion: 35 }),
  /** v36: údaje k tvárnicím pro objednávku. */
  35: (raw) => ({ ...raw, schemaVersion: 36 }),
  /** v37: potrubí ostatních profesí a prostupy. */
  36: (raw) => ({ ...raw, schemaVersion: 37, passages: {} }),
  /** v38: zařízení TZB, médium a vnitřní průměr potrubí. */
  37: (raw) => ({ ...raw, schemaVersion: 38, units: {} }),
  /** v39: vstupy tepelných ztrát a podlahového vytápění, rozdělovač. */
  38: (raw) => ({ ...raw, schemaVersion: 39 }),
  /** v40: fotovoltaika, baterie a spotřeba v čase. */
  39: (raw) => ({ ...raw, schemaVersion: 40 }),
  /** v41: karta stavby a podrobnosti denního zápisu. */
  40: (raw) => ({ ...raw, schemaVersion: 41 }),
  /** v42: místo a stav fotek, kontroly před zakrytím. */
  41: (raw) => ({ ...raw, schemaVersion: 42 }),
  /** v43: výdaje mimo faktury, sazba vlastní práce, vazba materiálu na rozpočet. */
  42: (raw) => ({ ...raw, schemaVersion: 43 }),
  /** v44: etapy stavby a platnost dokumentů. */
  43: (raw) => ({ ...raw, schemaVersion: 44 }),
  /** v45: stanice ČHMÚ pro počasí v deníku. */
  44: (raw) => ({ ...raw, schemaVersion: 45 }),
  /** v46: místo stavby na mapě. */
  45: (raw) => ({ ...raw, schemaVersion: 46 }),
  /** v47: uzemnění, hromosvod a ochranné pospojování. */
  46: (raw) => ({ ...raw, schemaVersion: 47 }),
  /** v48: volitelné kontroly tras a oddělené rezervy. Původní délky ponechat. */
  47: (raw) => ({ ...raw, schemaVersion: 48 }),
  /** v49: výchozí jištění pro návrh zapojení. */
  48: (raw) => ({ ...raw, schemaVersion: 49 }),
  /** v50: poptávky a došlé nabídky. */
  49: (raw) => ({ ...raw, schemaVersion: 50 }),
  /** v51: návaznosti etap, milníky a podúkoly. */
  50: (raw) => ({ ...raw, schemaVersion: 51 }),
  /** v52: smlouvy, platební kalendář a vícepráce. */
  51: (raw) => ({ ...raw, schemaVersion: 52 }),
  // přibyl původ cen, hodinová sazba a pracnost
  52: (raw) => ({ ...raw, schemaVersion: 53 }),
  // místnosti přibyla skladba povrchů
  53: (raw) => ({ ...raw, schemaVersion: 54 }),
  // tepelný výpočet umí skladby konstrukcí
  54: (raw) => ({ ...raw, schemaVersion: 55 }),
  // nastavení rozvodů má podklady dimenzování
  55: (raw) => ({ ...raw, schemaVersion: 56 }),
  // radiátory a zdroj tepla
  56: (raw) => ({ ...raw, schemaVersion: 57 }),
  // adresář kontaktů, starší projekt ho nemá
  57: (raw) => ({ ...raw, schemaVersion: 58 }),
  // vady a nedodělky, starší projekt je nemá
  58: (raw) => ({ ...raw, schemaVersion: 59 }),
  // smlouva má délku záruky a předané doklady, vada den reklamace
  59: (raw) => ({
    ...raw,
    ...(Array.isArray(raw['contracts']) && {
      contracts: raw['contracts'].map((c: Raw) => ({ warrantyMonths: null, handover: '', ...c })),
    }),
    ...(Array.isArray(raw['defects']) && {
      defects: raw['defects'].map((d: Raw) => ({ claimedOn: '', ...d })),
    }),
    schemaVersion: 60,
  }),
  // úkoly mohou navazovat na jiné úkoly
  60: (raw) => ({ ...raw, schemaVersion: 61 }),
  // základy
  61: (raw) => ({ ...raw, schemaVersion: 62 }),
  // střecha
  62: (raw) => ({ ...raw, schemaVersion: 63 }),
  // schodiště
  63: (raw) => ({ ...raw, schemaVersion: 64 }),
  // panely na střeše, zapojení do stringů, rok a ceny elektřiny
  64: (raw) => ({ ...raw, schemaVersion: 65 }),
  // údržba domu a odečty měřičů
  65: (raw) => ({ ...raw, schemaVersion: 66 }),
  // pasy dostaly úseky, bednění a etapu; dosavadní zadání platí beze změny
  66: (raw) => {
    const f = raw['foundation'] as Raw | undefined;
    if (!f) return { ...raw, schemaVersion: 67 };
    const strips = (f['strips'] as Raw[]).map((s) => ({
      ...s,
      formwork: null,
      stage: null,
      segments: [],
    }));
    return { ...raw, foundation: { ...f, strips, skippedWallIds: [] }, schemaVersion: 67 };
  },
  // deska má vlastní obrys, otvory a zesílení
  67: (raw) => {
    const f = raw['foundation'] as Raw | undefined;
    return {
      ...raw,
      ...(f && { foundation: { ...f, outline: null, features: [] } }),
      schemaVersion: 68,
    };
  },
  // objednávky betonu a dovoz vrstev
  68: (raw) => {
    const f = raw['foundation'] as Raw | undefined;
    return { ...raw, ...(f && { foundation: { ...f, orders: [] } }), schemaVersion: 69 };
  },
  // sítě po tabulích; označení sítě u desky zůstává a platí, dokud nevznikne vrstva
  69: (raw) => {
    const f = raw['foundation'] as object | undefined;
    return {
      ...raw,
      ...(f && { foundation: { ...f, sheets: [], meshes: [] } }),
      schemaVersion: 70,
    };
  },
  // provedení spojů uzemnění je nepovinné, starší projekt ho nemá
  70: (raw) => ({ ...raw, schemaVersion: 71 }),
  // dělení vodičů uzemnění na dodávané délky
  71: (raw) => {
    const work = raw['earthwork'] as object | undefined;
    return {
      ...raw,
      ...(work && { earthwork: { ...work, stock: [], noJoint: [] } }),
      schemaVersion: 72,
    };
  },
  // vývody ze zemniče
  72: (raw) => {
    const work = raw['earthwork'] as object | undefined;
    return {
      ...raw,
      ...(work && { earthwork: { ...work, leads: [] } }),
      schemaVersion: 73,
    };
  },
  // ztracené bednění nad pasem; dřívější tvárnice místo pasu zůstávají u pasu
  73: (raw) => {
    const f = raw['foundation'] as object | undefined;
    return {
      ...raw,
      ...(f && { foundation: { ...f, blockTypes: [], blockWalls: [] } }),
      schemaVersion: 74,
    };
  },
  // pravidla kladení tvárnic a ruční zásahy do kladečského plánu
  74: (raw) => {
    const f = raw['foundation'] as { blockTypes?: object[]; blockWalls?: object[] } | undefined;
    const laying = { cuts: null, cutAtMm: [], minCutMm: null, kerfMm: null, bondMm: null };
    const own = { startJoin: 'bond', endJoin: 'bond', openings: [], starts: [], fixed: [] };
    return {
      ...raw,
      ...(f && {
        foundation: {
          ...f,
          blockTypes: (f.blockTypes ?? []).map((x) => ({ ...x, laying })),
          blockWalls: (f.blockWalls ?? []).map((x) => ({ ...x, ...own })),
        },
      }),
      schemaVersion: 75,
    };
  },
  // výplň dořezů, palety po kusech, etapy po řadách a opravy výplně
  75: (raw) => {
    type Piece = { kind?: string };
    type Type = { perPallet?: number | null; pieces?: Piece[]; fill?: object | null };
    const f = raw['foundation'] as { blockTypes?: Type[]; blockWalls?: object[] } | undefined;
    return {
      ...raw,
      ...(f && {
        foundation: {
          ...f,
          blockTypes: (f.blockTypes ?? []).map(({ perPallet = null, ...x }) => ({
            ...x,
            maxPourMm: null,
            fill: x.fill ? { ...x.fill, cuts: [], byLength: false } : null,
            pieces: (x.pieces ?? []).map((v) => ({
              ...v,
              perPallet: v.kind === 'normal' ? perPallet : null,
              stock: 0,
            })),
          })),
          blockWalls: (f.blockWalls ?? []).map((x) => ({ ...x, rowStages: [], fillFixes: [] })),
        },
      }),
      schemaVersion: 76,
    };
  },
  // výztuž po prutech; odhad kg/m zůstává
  76: (raw) => {
    const f = raw['foundation'] as { blockWalls?: object[] } | undefined;
    return {
      ...raw,
      ...(f && {
        foundation: {
          ...f,
          blockWalls: (f.blockWalls ?? []).map((x) => ({ ...x, rebarKgPerM: null })),
          barTypes: [],
          bars: [],
        },
      }),
      schemaVersion: 77,
    };
  },
  // 77 → 78: potrubí složené z dílů; starší projekt ho nemá
  77: (raw) => ({ ...raw, schemaVersion: 78 }),
  // v79: odvětrání podloží a u prostupu zvlášť utěsnění a návaznost na izolaci
  78: (raw) => {
    const work = raw['pipework'] as { passages?: object[] } | undefined;
    return {
      ...raw,
      ...(work && {
        pipework: {
          ...work,
          passages: (work.passages ?? []).map((x) => ({ ...x, seal: '', barrier: '' })),
        },
      }),
      schemaVersion: 79,
    };
  },
  // v80: požadavky na spoje uzemnění; polohy svorek zůstanou nezadané
  79: (raw) => {
    const work = raw['earthwork'] as object | undefined;
    return {
      ...raw,
      ...(work && { earthwork: { ...work, rules: [] } }),
      schemaVersion: 80,
    };
  },
  // v81: model z cizího IFC jako podklad ve 3D; starší projekt ho nemá
  80: (raw) => ({ ...raw, schemaVersion: 81 }),
  // v82: pracovní prostor výkopu, místní plochy vrstev a tvar smazané stěny jsou nepovinné
  81: (raw) => ({ ...raw, schemaVersion: 82 }),
  // v83: oblasti a detaily styků sítě a otočení tvárnice jsou nepovinné
  82: (raw) => ({ ...raw, schemaVersion: 83 }),
  // v84: poloměr ohybu, rozsah profilů svorky a vrstvy ochrany jsou nepovinné
  83: (raw) => ({ ...raw, schemaVersion: 84 }),
  // v85: vzhled stavby, zeměpisná délka a časové pásmo jsou nepovinné
  84: (raw) => ({ ...raw, schemaVersion: 85 }),
  // v86: modely, podrobnosti vybavení a pozemek jsou nepovinné
  85: (raw) => ({ ...raw, schemaVersion: 86 }),
  // v87: barva světla a meze výkonu kanálů jsou nepovinné
  86: (raw) => ({ ...raw, schemaVersion: 87 }),
  // v88: sada stavebních výkresů je nepovinná
  87: (raw) => ({ ...raw, schemaVersion: 88 }),
  // v89: nastavení kvalitního obrázku u pohledu je nepovinné
  88: (raw) => ({ ...raw, schemaVersion: 89 }),
  // v90: postup stavby je nepovinný, bez něj platí výchozí kroky
  89: (raw) => ({ ...raw, schemaVersion: 90 }),
  // v91: nastavení prezentace je nepovinné
  90: (raw) => ({ ...raw, schemaVersion: 91 }),
  // v92: místní odpory potrubí z tvarovek jsou nepovinné, bez nich platí násobek
  91: (raw) => ({ ...raw, schemaVersion: 92 }),
  // v93: poloha pozemku na mapě je nepovinná
  92: (raw) => ({ ...raw, schemaVersion: 93 }),
  // v94: skladby konstrukcí a jejich přiřazení jsou nepovinné
  93: (raw) => ({ ...raw, schemaVersion: 94 }),
};

export function schemaVersionOf(raw: Raw): number {
  const v = raw['schemaVersion'] ?? raw['version'];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    throw new EdcError('invalid-project', 'Projekt nemá platnou verzi schématu.');
  }
  return v;
}

/** Převede surový projekt libovolné podporované verze na aktuální verzi. */
export function migrateProject(raw: Raw, target = SCHEMA_VERSION): Raw {
  let version = schemaVersionOf(raw);
  if (version > target) {
    throw new EdcError(
      'unsupported-version',
      `Projekt má novější verzi schématu (${version}) než aplikace (${target}).`,
    );
  }
  let current = raw;
  while (version < target) {
    const step = migrations[version];
    if (!step) throw new EdcError('unsupported-version', `Chybí migrace z verze ${version}.`);
    current = step(current);
    version += 1;
  }
  return current;
}
