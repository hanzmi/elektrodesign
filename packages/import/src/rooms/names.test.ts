import { describe, expect, it } from 'vitest';
import { roomName, roomTypeFromName } from './names';

describe('název a druh místnosti z tabulky', () => {
  it('VELKÁ PÍSMENA → první velké, zkratky bez samohlásek (KK, WC) zůstanou', () => {
    expect(roomName('ZÁDVEŘÍ')).toBe('Zádveří');
    expect(roomName('TECH. MÍSTNOST')).toBe('Tech. místnost');
    expect(roomName('OBÝVACÍ POKOJ S KK')).toBe('Obývací pokoj s KK');
    expect(roomName('KOUPELNA S WC')).toBe('Koupelna s WC');
    expect(roomName('  ŠATNA ')).toBe('Šatna');
  });

  it('název psaný normálně se nemění', () => {
    expect(roomName('Pokoj pro hosty')).toBe('Pokoj pro hosty');
  });

  it('druh podle klíčových slov; bez shody obecná místnost s nízkou jistotou', () => {
    const cases: [string, string][] = [
      ['Zádveří', 'hall'],
      ['Tech. místnost', 'technical'],
      ['Obývací pokoj s KK', 'living-kitchen'],
      ['Spíž', 'storage'],
      ['Chodba', 'hall'],
      ['Pokoj', 'room'],
      ['Ložnice', 'bedroom'],
      ['Koupelna s WC', 'bathroom'],
      ['Pracovna', 'room'],
      ['Garáž', 'garage'],
      ['WC', 'wc'],
      ['Kuchyň', 'kitchen'],
      ['Terasa', 'outdoor'],
    ];
    for (const [name, type] of cases) {
      expect(roomTypeFromName(name), name).toEqual({ type, matched: true });
    }
    expect(roomTypeFromName('Sauna')).toEqual({ type: 'room', matched: false });
  });
});
