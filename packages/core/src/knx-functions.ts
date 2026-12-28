import { type GaRole, gaAreaOf, gaFunctionOf } from './knx';
import type { Id } from './ids';
import type { ControlFunction, KeyAction, KnxFunction, Project } from './model';

/** Povel, který může mít centrální funkce. */
export const CENTRAL_ROLES = [
  'light.switch',
  'light.value',
  'blind.move',
  'blind.position',
] as const satisfies readonly GaRole[];
export type CentralRole = (typeof CENTRAL_ROLES)[number];

/** Hodnota, kterou si přístroj může uložit do scény. */
export const SCENE_ROLES = [
  'light.switch',
  'light.value',
  'light.cct',
  'colour.rgb',
  'colour.rgbw',
  'blind.position',
  'blind.slat',
] as const satisfies readonly GaRole[];
export type SceneRole = (typeof SCENE_ROLES)[number];

/** Proč hodnota k roli nepatří, jinak null. Jednotky: 0/1, %, K a #rrggbb nebo #rrggbbww. */
export function roleValueIssue(role: GaRole, value: number | string): string | null {
  const whole = (max: number, min = 0) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
  switch (role) {
    case 'light.switch':
    case 'blind.move':
      return whole(1) ? null : 'Hodnota je 0 nebo 1.';
    case 'light.value':
    case 'blind.position':
    case 'blind.slat':
      return whole(100) ? null : 'Hodnota je celé číslo 0–100 %.';
    case 'light.cct':
      return whole(12000, 1) ? null : 'Teplota chromatičnosti je 1–12000 K.';
    case 'colour.rgb':
      return /^#[0-9a-f]{6}$/i.test(String(value)) ? null : 'Barva má tvar #rrggbb.';
    case 'colour.rgbw':
      return /^#[0-9a-f]{8}$/i.test(String(value)) ? null : 'Barva RGBW má tvar #rrggbbww.';
    default:
      return 'Tuto roli nejde nastavit.';
  }
}

/** Role adresy funkce; sada scén má vlastní typ, zpoždění a program adresu nemají. */
export const knxFunctionRole = (f: KnxFunction): CentralRole | 'scene' | null =>
  f.kind === 'central' ? f.role : f.kind === 'scenes' ? 'scene' : null;

/** Funkce vazby a adresy pro cíl `function`; null = funkce se neovládá. */
export function knxFunctionControl(f: KnxFunction): ControlFunction | null {
  const role = knxFunctionRole(f);
  return role === null ? null : role === 'scene' ? 'scene' : gaFunctionOf(role);
}

/** Povely klávesy, které funkce umí. */
export function knxFunctionActions(f: KnxFunction): KeyAction[] {
  if (f.kind === 'scenes') return ['scene'];
  if (f.kind !== 'central') return [];
  if (f.role === 'light.switch') return ['off', 'on', 'toggle'];
  return f.role === 'blind.move' ? ['up', 'down'] : [];
}

/** Datový typ volání scény; ostatní typy jsou ve schématu rolí. */
export const SCENE_DPT = '17.001';

/** Střední skupina adresy v hlavní skupině centrálních funkcí. */
export const centralMiddle = (role: CentralRole | 'scene'): number =>
  role === 'scene' ? 2 : gaAreaOf(role) === 'light' ? 0 : 1;
export const CENTRAL_MIDDLE_NAMES = ['Světla', 'Žaluzie', 'Scény'] as const;

/** Proč funkce v projektu nedává smysl, jinak null. Společné pro příkaz i kontrolu souboru. */
export function knxFunctionIssue(
  p: Pick<Project, 'devices' | 'knxFunctions'>,
  f: KnxFunction,
): string | null {
  const known = (id: Id) => id in p.devices;
  switch (f.kind) {
    case 'central':
      return f.except.every(known) ? null : 'Vyjmutý prvek neexistuje.';
    case 'scenes': {
      if (new Set(f.scenes.map((s) => s.number)).size !== f.scenes.length)
        return 'Číslo scény se v sadě opakuje.';
      for (const s of f.scenes) {
        const seen = new Set(s.states.map((x) => `${x.deviceId}#${x.role}`));
        if (seen.size !== s.states.length) return `Scéna ${s.number} nastavuje totéž dvakrát.`;
        for (const x of s.states) {
          if (!known(x.deviceId)) return `Scéna ${s.number} nastavuje neexistující prvek.`;
          const issue = roleValueIssue(x.role, x.value);
          if (issue) return `Scéna ${s.number}: ${issue}`;
        }
      }
      return null;
    }
    case 'offDelay':
      if (!known(f.deviceId)) return 'Prvek zpožděného vypnutí neexistuje.';
      return Object.values(p.knxFunctions).some(
        (x) => x.kind === 'offDelay' && x.id !== f.id && x.deviceId === f.deviceId,
      )
        ? 'Prvek už zpožděné vypnutí má.'
        : null;
    case 'schedule': {
      const run = p.knxFunctions[f.functionId];
      if (run?.kind === 'central') return roleValueIssue(run.role, f.value);
      if (run?.kind !== 'scenes') return 'Program spouští centrální povel nebo scénu.';
      return Number.isInteger(f.value) && f.value >= 1 && f.value <= 64
        ? null
        : 'Číslo scény musí být 1 až 64.';
    }
  }
}
