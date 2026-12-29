import type { HistoryEntry } from '@ed/core';
import i18n from './i18n';

/** Kroky schválené přes MCP; stejný text ukládá relace MCP. */
export const MCP_STEP = 'Návrh MCP';

const named = (type: string, count: number) => {
  const name = i18n.t(`history.command.${type}`);
  return count > 1 ? `${name} (${i18n.t('history.times', { count })})` : name;
};
const known = (type: string) => i18n.exists(`history.command.${type}`);

/** Čitelný název kroku historie: druh změny a počet, u návrhů jejich název. */
export function historyName(e: HistoryEntry): string {
  if (e.label === MCP_STEP) return i18n.t('history.mcp');
  if (!known(e.label)) return e.label;
  return named(e.label, e.commands.find((c) => c.type === e.label)?.count ?? 1);
}

/** Z čeho se složený krok skládá; u jednoduchého nic. */
export function historyParts(e: HistoryEntry): string[] {
  if (e.commands.length < 2 && known(e.label)) return [];
  return e.commands.map((c) => (known(c.type) ? named(c.type, c.count) : c.type));
}
