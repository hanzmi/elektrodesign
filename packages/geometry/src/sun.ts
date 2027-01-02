import { type Project, validTimeZone } from '@ed/core';
import type { Xyz } from './visual-scene';

/**
 * Poloha Slunce podle rovnic NOAA (Meeus, Astronomical Algorithms). Pro roky 1950 až 2050 se
 * azimut a výška liší od přesného výpočtu o setiny stupně. Slouží pro obraz stínů, nenahrazuje
 * posouzení oslunění.
 */
const RAD = Math.PI / 180;
const sin = (deg: number) => Math.sin(deg * RAD);
const cos = (deg: number) => Math.cos(deg * RAD);
const wrap = (deg: number) => ((deg % 360) + 360) % 360;

export interface SunPosition {
  /** Azimut od skutečného severu po směru hodin. */
  azimuthDeg: number;
  /** Výška středu Slunce nad vodorovným obzorem včetně lomu v atmosféře. */
  elevationDeg: number;
}
export function sunPosition(utcMs: number, latitude: number, longitude: number): SunPosition {
  const day = utcMs / 86_400_000 + 2_440_587.5;
  // rozdíl zemského a světového času je kolem 70 s
  const t = (day + 70 / 86_400 - 2_451_545) / 36_525;
  const mean = wrap(280.46646 + t * (36_000.76983 + t * 0.0003032));
  const anomaly = 357.52911 + t * (35_999.05029 - 0.0001537 * t);
  const centre =
    sin(anomaly) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    sin(2 * anomaly) * (0.019993 - 0.000101 * t) +
    sin(3 * anomaly) * 0.000289;
  const node = 125.04 - 1934.136 * t;
  const apparent = mean + centre - 0.00569 - 0.00478 * sin(node);
  const tilt =
    23 +
    (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 +
    0.00256 * cos(node);
  const declination = Math.asin(sin(tilt) * sin(apparent)) / RAD;
  const ascension = Math.atan2(cos(tilt) * sin(apparent), cos(apparent)) / RAD;
  const d = day - 2_451_545;
  const sidereal = 280.46061837 + 360.98564736629 * d + 0.000387933 * t * t;
  const hour = wrap(sidereal - 0.00478 * sin(node) * cos(tilt) + longitude - ascension);
  const height =
    Math.asin(sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(hour)) /
    RAD;
  const azimuth = wrap(
    Math.atan2(sin(hour), cos(hour) * sin(latitude) - Math.tan(declination * RAD) * cos(latitude)) /
      RAD +
      180,
  );
  return { azimuthDeg: azimuth, elevationDeg: height + refraction(height) };
}
/** Lom pro běžný tlak a teplotu, stupně. */
function refraction(height: number) {
  if (height > 85 || height < -0.575) return 0;
  const k = Math.tan(height * RAD);
  const seconds =
    height > 5
      ? 58.1 / k - 0.07 / k ** 3 + 0.000086 / k ** 5
      : 1735 + height * (-518.2 + height * (103.4 + height * (-12.79 + height * 0.711)));
  return seconds / 3600;
}

/** Směr od stavby ke Slunci v osách scény. `topAzimuthDeg` říká, kam míří horní okraj výkresu. */
export function sunDirection(
  { azimuthDeg, elevationDeg }: SunPosition,
  topAzimuthDeg: number,
): Xyz {
  const a = azimuthDeg - topAzimuthDeg;
  return [sin(a) * cos(elevationDeg), sin(elevationDeg), -cos(a) * cos(elevationDeg)];
}
/** Délka stínu svislé tyče na vodorovné rovině; pod obzorem není. */
export const shadowLengthMm = (heightMm: number, elevationDeg: number) =>
  elevationDeg > 0 ? heightMm / Math.tan(elevationDeg * RAD) : null;

export interface LocalTime {
  /** RRRR-MM-DD */
  date: string;
  /** HH:MM */
  time: string;
}
/** Posun místního času proti UTC v daném okamžiku, minuty. */
export function utcOffsetMin(utcMs: number, timeZone: string) {
  const { date, time } = localTime(utcMs, timeZone);
  return Math.round(
    (Date.parse(`${date}T${time}:00Z`) - Math.floor(utcMs / 60_000) * 60_000) / 60_000,
  );
}
export function localTime(utcMs: number, timeZone: string): LocalTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      ...({ year: 'numeric', month: '2-digit', day: '2-digit' } as const),
      ...({ hour: '2-digit', minute: '2-digit' } as const),
    })
      .formatToParts(utcMs)
      .map((x) => [x.type, x.value]),
  );
  return {
    date: `${parts['year']}-${parts['month']}-${parts['day']}`,
    time: `${parts['hour']}:${parts['minute']}`,
  };
}
/**
 * Místní čas → absolutní okamžik. Při přechodu na letní čas hodina chybí (`gap`), při návratu je
 * dvakrát (`twice`) a bere se dřívější.
 */
export function absoluteTime({ date, time }: LocalTime, timeZone: string) {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(wanted)) return null;
  const hits = [-1, 1]
    .map((d) => wanted - utcOffsetMin(wanted + d * 86_400_000, timeZone) * 60_000)
    .filter((ms) => {
      const back = localTime(ms, timeZone);
      return back.date === date && back.time === time;
    })
    .sort((a, b) => a - b);
  const first = hits[0];
  if (first === undefined)
    return {
      utcMs: wanted - utcOffsetMin(wanted - 86_400_000, timeZone) * 60_000,
      note: 'gap' as const,
    };
  return { utcMs: first, note: hits.some((h) => h !== first) ? ('twice' as const) : null };
}

/** Ukázková poloha pro projekt bez zadané polohy; vždy se označí jako ukázka. */
export const SAMPLE_PLACE = { latitude: 50, longitude: 15, timeZone: 'Europe/Prague' };
export interface SunSetup {
  latitude: number;
  longitude: number;
  timeZone: string;
  topAzimuthDeg: number;
  /** Údaje, které v projektu chybí a jsou nahrazené ukázkou. */
  sample: ('place' | 'timeZone' | 'north')[];
}
export function sunSetup(p: Project): SunSetup {
  const e = p.energy;
  const own = e?.latitude !== undefined && e.longitude !== undefined;
  const zone = e?.timeZone && validTimeZone(e.timeZone) ? e.timeZone : undefined;
  return {
    latitude: own ? e.latitude! : SAMPLE_PLACE.latitude,
    longitude: own ? e.longitude! : SAMPLE_PLACE.longitude,
    timeZone: zone ?? SAMPLE_PLACE.timeZone,
    topAzimuthDeg: e?.topAzimuthDeg ?? 0,
    sample: [
      ...(own ? [] : (['place'] as const)),
      ...(zone ? [] : (['timeZone'] as const)),
      ...(e?.topAzimuthDeg === undefined ? (['north'] as const) : []),
    ],
  };
}
export function projectSun(p: Project, utcMs: number) {
  const setup = sunSetup(p);
  const position = sunPosition(utcMs, setup.latitude, setup.longitude);
  return {
    ...{ setup, utcMs, local: localTime(utcMs, setup.timeZone) },
    utcOffsetMin: utcOffsetMin(utcMs, setup.timeZone),
    ...position,
    /** Směr ke Slunci v osách scény; v noci přímé světlo není. */
    direction: sunDirection(position, setup.topAzimuthDeg),
    up: position.elevationDeg > 0,
  };
}
