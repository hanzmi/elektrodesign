# Přejímka základů · #298

Vstupy jsou syntetické. Slouží ke kontrole výpočtů a kompatibility uložených dat. Rozměry ani spotřeby nejsou doporučením pro stavbu.

## Očekávané a naměřené výsledky

| Případ | Očekáváno | Ověřeno |
| --- | --- | --- |
| Dům A, obvodový pas | 35 m × 0,5 m × 0,5 m | 8,75 m³ |
| Dům A, výplň bednění | 2 × 70 ks × 15 l | 2,10 m³ |
| Dům A, štěrk | 9,5 m × 7,5 m × 0,2 m | 14,25 m³ |
| Dům A, beton | 8,75 + 2,10 + 12 m³ | 22,85 m³ |
| Dům B, příkazy editoru a MCP | Shodné zdroje, nákup a rozpis po uložení | Shoda pro celý dům, etapy 1 a 2 i položky bez etapy |
| Dům 66, původní pas | 36 m × 0,5 m × 0,8 m | 14,4 m³ po importu i obnově |
| Dům 66, rozšíření na 600 mm | 17,28 m³ a po vrácení 14,4 m³ | Obě hodnoty souhlasí |
| Dům A, sledování odpadu | Tři kroky, odskok 250 mm, chybějící prostup | Shoda v Chromiu při 1280 × 900 a 390 × 844 |

Soubor `fixtures/foundation/house-v66.edc` vytvořil zapisovač z revize `f28a855416bac0f378600bb4bdd7dd3b8f96bb63`. Obsahuje jedno podlaží, čtyři obvodové stěny v osách 10 × 8 m, pas a vrstvu štěrku. Historický výpočet dal 14,4 m³. Test načítá původní archiv a samostatně také původní data z IndexedDB. Před prvním uložením kontroluje, že čtení nepřepsalo starší záznam.

## Opakování

- `pnpm exec vitest run fixtures/foundation apps/web/src/mcpComposite.test.ts`
- Po sestavení v `apps/web` spustit `pnpm exec playwright test e2e/foundation.spec.ts -g 'EDC 66|sledovat odpad'`.

Porovnání výkazů domů A a B vynechává úvodní list s identitou revize. Porovnává řádky ostatních listů, nikoli binární podobu souborů. Mobilní test používá emulaci Chromia. Zbývá uživatelská zkouška bez nápovědy, kombinace starších dat s LPS a oprávněními spolupracovníků a měření rozsáhlého výpočtu včetně zrušení ve Workeru.
