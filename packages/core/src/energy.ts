import { z } from 'zod';

/** Fotovoltaika, baterie a spotřeba v čase. Údaje výrobků i ceny zadává uživatel. */
const hour = z.number().min(0).max(24);
const kw = z.number().nonnegative().max(1000);
const key = z.string().min(1);
const pct = z.number().min(0).max(100);
const mm = z.number().min(100).max(10_000);
const positive = z.number().positive().max(10_000);
/** Teplotní součinitel z katalogového listu, % na °C. */
const perKelvin = z.number().min(-5).max(5);
const celsius = z.number().min(-60).max(120);
const money = z.number().nonnegative().max(1e9);
const controlled = {
  id: key,
  name: z.string(),
  /** Napájí se i při výpadku sítě. */
  backup: z.boolean(),
  /** Energie za den a výkon. */
  kwh: z.number().nonnegative().max(1000),
  minKw: kw,
  maxKw: kw.positive(),
  /** Okno, kdy smí běžet, h; stejné hodnoty = celý den. */
  from: hour,
  to: hour,
  control: z.enum(['direct', 'surplus']),
};

export const pvPanelSchema = z.strictObject({
  name: z.string(),
  /** Jmenovitý výkon, W, a rozměry. Bez nich se panely na střechu nerozloží. */
  wp: positive.optional(),
  widthMm: mm.optional(),
  heightMm: mm.optional(),
  /** Napětí a proudy při STC (25 °C). */
  vocV: positive.optional(),
  vmpV: positive.optional(),
  iscA: positive.optional(),
  impA: positive.optional(),
  vocPct: perKelvin.optional(),
  pmaxPct: perKelvin.optional(),
  iscPct: perKelvin.optional(),
  /** Nejvyšší systémové napětí panelu, V. */
  maxSystemV: positive.optional(),
});
/** Panely na ploše šikmé střechy; počet, sklon a azimut se počítají z modelu. */
const mount = z.strictObject({
  roofId: key,
  /** Strana půdorysu části střechy, od které plocha stoupá. */
  side: z.int().min(0).max(199),
  portrait: z.boolean(),
  /** Odstup od okrajů plochy a mezera mezi panely. */
  marginMm: z.number().min(0).max(10_000),
  gapMm: z.number().min(0).max(1000),
  /** Vynechané panely, třeba kvůli oknu nebo komínu. */
  without: z.array(z.string().max(60)).max(2000),
});
export const energySettingsSchema = z.strictObject({
  latitude: z.number().min(-66).max(66).optional(),
  /** Zeměpisná délka a časové pásmo IANA pro polohu Slunce; kladná na východ. */
  longitude: z.number().min(-180).max(180).optional(),
  timeZone: z.string().max(60).optional(),
  source: z.string().optional(),
  /** Kam míří horní okraj výkresu: 0 = sever, 90 = východ. */
  topAzimuthDeg: z.number().min(0).max(360).optional(),
  panel: pvPanelSchema.optional(),
  /** Pole panelů se stejným sklonem a azimutem. */
  pv: z
    .array(
      z.strictObject({
        id: key,
        name: z.string(),
        kwp: z.number().positive().max(1000),
        tiltDeg: z.number().min(0).max(90),
        /** 0 = jih, 90 = západ, −90 = východ. */
        azimuthDeg: z.number().min(-180).max(180),
        lossPct: pct,
        /** S umístěním na střeše se výkon, sklon a azimut berou z něj. */
        mount: mount.optional(),
      }),
    )
    .optional(),
  inverter: z
    .strictObject({
      acKw: kw.positive(),
      backupKw: kw.optional(),
      /** Nejvyšší stejnosměrné napětí na vstupu, V. */
      maxDcV: positive.optional(),
      /** Vstupy MPPT s rozsahem napětí a největším proudem. */
      trackers: z
        .array(
          z.strictObject({
            id: key,
            name: z.string(),
            minV: positive.optional(),
            maxV: positive.optional(),
            maxA: positive.optional(),
            maxIscA: positive.optional(),
          }),
        )
        .max(50)
        .optional(),
    })
    .optional(),
  /** Panely zapojené do série a stejné série vedle sebe na jednom vstupu. */
  strings: z
    .array(
      z.strictObject({
        id: key,
        name: z.string(),
        fieldId: key.nullable(),
        trackerId: key.nullable(),
        count: z.int().min(1).max(200),
        parallel: z.int().min(1).max(50),
      }),
    )
    .max(200)
    .optional(),
  /** Nejnižší a nejvyšší teplota článků, pro kterou se napětí kontroluje, °C. */
  cellMinC: celsius.optional(),
  cellMaxC: celsius.optional(),
  battery: z
    .strictObject({
      usableKwh: z.number().positive().max(10000),
      chargeKw: kw,
      dischargeKw: kw,
      /** Účinnost nabití a vybití dohromady. */
      roundTripPct: z.number().positive().max(100),
      /** Část kapacity, kterou běžný provoz nechá pro výpadek. */
      reservePct: pct,
    })
    .optional(),
  /** Dovolený odběr ze sítě a přetok, kW. */
  importKw: kw.positive().optional(),
  exportKw: kw.optional(),
  loads: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal('profile'),
          id: key,
          name: z.string(),
          backup: z.boolean(),
          hourlyKw: z.array(kw).length(24),
        }),
        z.strictObject({ kind: z.literal('appliance'), ...controlled }),
        z.strictObject({ kind: z.literal('ev'), ...controlled }),
      ]),
    )
    .optional(),
  days: z
    .array(
      z.strictObject({
        id: key,
        name: z.string(),
        month: z.int().min(1).max(12),
        day: z.int().min(1).max(31),
        /** Podíl jasné oblohy; s vlastní výrobou se nepoužije. */
        skyPct: pct,
        /** Vlastní hodinová výroba, kW. */
        pvKw: z.array(kw).length(24).optional(),
        startSocPct: pct.optional(),
        outage: z.strictObject({ from: hour, to: hour }).optional(),
      }),
    )
    .max(12)
    .optional(),
  /** Rok po měsících a ceny. */
  year: z
    .strictObject({
      /** Výroba po měsících, kWh, třeba z PVGIS. */
      pvKwh: z.array(z.number().nonnegative().max(1e6)).length(12).optional(),
      /** Spotřeba v měsíci proti zadanému dni, %. */
      loadPct: z.array(z.number().min(0).max(1000)).length(12).optional(),
      /** Cena odběru po hodinách a výkupu, Kč/kWh. */
      buyKc: z.array(z.number().min(0).max(1000)).length(24).optional(),
      sellKc: z.number().min(-1000).max(1000).optional(),
      /** Pořízení po odečtení dotace a roční náklady, Kč. */
      investKc: money.optional(),
      yearlyKc: money.optional(),
    })
    .optional(),
});
export type EnergySettings = z.infer<typeof energySettingsSchema>;
export type PvPanel = z.infer<typeof pvPanelSchema>;
export type PvMount = z.infer<typeof mount>;
export type PvField = NonNullable<EnergySettings['pv']>[number];
export type PvString = NonNullable<EnergySettings['strings']>[number];
export type PvTracker = NonNullable<NonNullable<EnergySettings['inverter']>['trackers']>[number];
export type EnergyLoad = NonNullable<EnergySettings['loads']>[number];
export type EnergyDay = NonNullable<EnergySettings['days']>[number];
export type EnergyYear = NonNullable<EnergySettings['year']>;
