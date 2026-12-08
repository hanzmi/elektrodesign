import cz202612 from './cz-2026-12.json' with { type: 'json' };
import { parseProfile } from '../profile';
import type { RulesProfile } from '../schema';

const raw: Record<string, unknown> = { 'CZ-2026-12': cz202612 };

export const availableProfiles = Object.keys(raw);

export function loadBuiltinProfile(id: string): RulesProfile {
  const data = raw[id];
  if (data === undefined) throw new Error(`Neznámý profil pravidel ${id}.`);
  return parseProfile(data);
}
