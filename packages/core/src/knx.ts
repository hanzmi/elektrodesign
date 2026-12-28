import type { ControlFunction, KeyAction } from './model';

/**
 * Schéma skupinových adres podle rolí: hlavní skupina = oblast, střední = role, podskupina =
 * pořadové číslo funkce (stejné ve všech rolích téže funkce). Schéma je konfigurace projektu.
 */

/** Oblast = hlavní skupina. */
export const GA_AREAS = ['light', 'blind', 'contact', 'motion', 'colour'] as const;
export type GaArea = (typeof GA_AREAS)[number];

/** Role adresy ve funkci (co komunikační objekt dělá). */
export const GA_ROLES = [
  'light.switch',
  'light.dim',
  'light.value',
  'light.switchStatus',
  'light.valueStatus',
  'light.cct',
  'light.cctStatus',
  'blind.move',
  'blind.step',
  'blind.position',
  'blind.slat',
  'blind.positionStatus',
  'blind.slatStatus',
  'contact.state',
  'motion.state',
  'colour.rgb',
  'colour.rgbStatus',
  'colour.rgbw',
  'colour.rgbwStatus',
] as const;
export type GaRole = (typeof GA_ROLES)[number];

export interface KnxScheme {
  /** Hlavní skupina vyhrazená pro centrální funkce; generátor do ní nic nedává. */
  central: { main: number; name: string };
  areas: Record<GaArea, { main: number; name: string }>;
  /** Střední skupina, datový typ („1.001“) a název role. */
  roles: Record<GaRole, { middle: number; dpt: string; name: string }>;
}

/** Schéma pro projekt, který ještě vlastní nemá; při prvním použití se do projektu uloží. */
export const DEFAULT_KNX_SCHEME: KnxScheme = {
  central: { main: 0, name: 'Centrální' },
  areas: {
    light: { main: 1, name: 'Osvětlení' },
    blind: { main: 2, name: 'Žaluzie' },
    contact: { main: 3, name: 'Okna a dveře' },
    motion: { main: 4, name: 'Pohyb' },
    // oblast osvětlení už pro barvy nemá dost středních skupin
    colour: { main: 5, name: 'Barvy světel' },
  },
  roles: {
    'light.switch': { middle: 0, dpt: '1.001', name: 'spínání' },
    'light.dim': { middle: 1, dpt: '3.007', name: 'relativní stmívání' },
    'light.value': { middle: 2, dpt: '5.001', name: 'hodnota' },
    'light.switchStatus': { middle: 3, dpt: '1.001', name: 'stav spínání' },
    'light.valueStatus': { middle: 4, dpt: '5.001', name: 'stav hodnoty' },
    'light.cct': { middle: 5, dpt: '7.600', name: 'teplota chromatičnosti' },
    'light.cctStatus': { middle: 6, dpt: '7.600', name: 'stav teploty' },
    'blind.move': { middle: 0, dpt: '1.008', name: 'nahoru/dolů' },
    'blind.step': { middle: 1, dpt: '1.007', name: 'krok/stop' },
    'blind.position': { middle: 2, dpt: '5.001', name: 'poloha' },
    'blind.slat': { middle: 3, dpt: '5.001', name: 'lamely' },
    'blind.positionStatus': { middle: 4, dpt: '5.001', name: 'stav polohy' },
    'blind.slatStatus': { middle: 5, dpt: '5.001', name: 'stav lamel' },
    'contact.state': { middle: 0, dpt: '1.019', name: 'stav kontaktu' },
    'motion.state': { middle: 0, dpt: '1.002', name: 'detekce' },
    'colour.rgb': { middle: 0, dpt: '232.600', name: 'barva RGB' },
    'colour.rgbStatus': { middle: 1, dpt: '232.600', name: 'stav barvy RGB' },
    'colour.rgbw': { middle: 2, dpt: '251.600', name: 'barva RGBW' },
    'colour.rgbwStatus': { middle: 3, dpt: '251.600', name: 'stav barvy RGBW' },
  },
};

/** Oblast, do které role patří. */
export const gaAreaOf = (role: GaRole): GaArea => role.slice(0, role.indexOf('.')) as GaArea;

/** Proč schéma nejde použít (hlavní skupiny nebo role se kryjí, hodnota mimo rozsah); jinak null. */
export function knxSchemeIssue(s: KnxScheme): string | null {
  const whole = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;
  const mains = [s.central, ...GA_AREAS.map((a) => s.areas[a])];
  if (mains.some((m) => !whole(m.main, 31))) return 'Hlavní skupina je celé číslo 0–31.';
  if (new Set(mains.map((m) => m.main)).size < mains.length)
    return 'Každá oblast musí mít vlastní hlavní skupinu.';
  if ([...mains, ...GA_ROLES.map((r) => s.roles[r])].some((x) => !x.name.trim()))
    return 'Oblast ani role nesmí být bez názvu.';
  const seen = new Set<string>();
  for (const role of GA_ROLES) {
    const { middle, dpt } = s.roles[role];
    if (!whole(middle, 7)) return 'Střední skupina je celé číslo 0–7.';
    if (!/^\d{1,3}\.\d{3}$/.test(dpt)) return 'Datový typ má tvar 1.001.';
    const key = `${gaAreaOf(role)}/${middle}`;
    if (seen.has(key)) return 'Dvě role jedné oblasti nesmí mít stejnou střední skupinu.';
    seen.add(key);
  }
  return null;
}

/** Funkce vazby, pod kterou se role ukládá. */
export function gaFunctionOf(role: GaRole): ControlFunction {
  switch (role) {
    case 'light.dim':
    case 'light.value':
    case 'light.valueStatus':
    case 'light.cct':
    case 'light.cctStatus':
    case 'colour.rgb':
    case 'colour.rgbStatus':
    case 'colour.rgbw':
    case 'colour.rgbwStatus':
      return 'dim';
    case 'light.switch':
    case 'light.switchStatus':
    case 'contact.state':
    case 'motion.state':
      return 'switch';
    default:
      return 'blind';
  }
}

/** Role povelu bez uložené role (adresy z dřívějších verzí); scéna ve schématu není. */
export const FUNCTION_ROLE: Record<ControlFunction, GaRole | 'scene'> = {
  switch: 'light.switch',
  dim: 'light.dim',
  blind: 'blind.move',
  scene: 'scene',
};

/** Role adresy: uložená, u starších adres odvozená z funkce. */
export const gaRoleOf = (g: {
  role?: GaRole | undefined;
  function: ControlFunction;
}): GaRole | 'scene' => g.role ?? FUNCTION_ROLE[g.function];

/** Role, na kterou povel klávesy vysílá. */
export const ACTION_ROLE: Record<KeyAction, GaRole | 'scene'> = {
  toggle: 'light.switch',
  on: 'light.switch',
  off: 'light.switch',
  brighter: 'light.dim',
  darker: 'light.dim',
  up: 'blind.move',
  down: 'blind.move',
  stepUp: 'blind.step',
  stepDown: 'blind.step',
  scene: 'scene',
};
