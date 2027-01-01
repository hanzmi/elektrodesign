# Přejímka základů · #298

Vstupy jsou syntetické. Slouží ke kontrole výpočtů a kompatibility uložených dat. Rozměry ani spotřeby nejsou doporučením pro stavbu.

## Očekávané a naměřené výsledky

| Případ                       | Očekáváno                                   | Ověřeno                                             |
| ---------------------------- | ------------------------------------------- | --------------------------------------------------- |
| Dům A, obvodový pas          | 35 m × 0,5 m × 0,5 m                        | 8,75 m³                                             |
| Dům A, výplň bednění         | 2 × 70 ks × 15 l                            | 2,10 m³                                             |
| Dům A, štěrk                 | 9,5 m × 7,5 m × 0,2 m                       | 14,25 m³                                            |
| Dům A, beton                 | 8,75 + 2,10 + 12 m³                         | 22,85 m³                                            |
| Dům B, příkazy editoru a MCP | Shodné zdroje, nákup a rozpis po uložení    | Shoda pro celý dům, etapy 1 a 2 i položky bez etapy |
| Dům 66, původní pas          | 36 m × 0,5 m × 0,8 m                        | 14,4 m³ po importu i obnově                         |
| Dům 66, rozšíření na 600 mm  | 17,28 m³ a po vrácení 14,4 m³               | Obě hodnoty souhlasí                                |
| Dům A, sledování odpadu      | Tři kroky, odskok 250 mm, chybějící prostup | Shoda v Chromiu při 1280 × 900 a 390 × 844          |

Soubor `fixtures/foundation/house-v66.edc` vytvořil zapisovač z revize `f28a855416bac0f378600bb4bdd7dd3b8f96bb63`. Obsahuje jedno podlaží, čtyři obvodové stěny v osách 10 × 8 m, pas a vrstvu štěrku. Historický výpočet dal 14,4 m³. Test načítá původní archiv a samostatně také původní data z IndexedDB. Před prvním uložením kontroluje, že čtení nepřepsalo starší záznam.

## Opakování

- `pnpm exec vitest run fixtures/foundation apps/web/src/mcpComposite.test.ts`
- Po sestavení v `apps/web` spustit `pnpm exec playwright test e2e/foundation.spec.ts -g 'EDC 66|sledovat odpad'`.

Porovnání výkazů domů A a B vynechává úvodní list s identitou revize. Porovnává řádky ostatních listů, nikoli binární podobu souborů. Mobilní test používá emulaci Chromia. Zbývá uživatelská zkouška bez nápovědy na skutečném zařízení.

## Starší projekt s ochranou před bleskem

Soubor `fixtures/foundation/house-lps-v66.edc` vytvořil stejný historický zapisovač jako Dům 66. Přidává vodorovný zemnič a jímací vedení po 5 m, jeden svod 3,8 m a zkušební svorku. Zkušební nastavení požaduje dva svody. Po načtení zůstává nález chybějícího svodu i nedoloženého zdroje LPS. Nejde o normové posouzení.

| Oprávnění MCP    | Očekávaný a ověřený výsledek                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| Stavba           | Vidí svod. Změní šířku pasu. Samostatnou úpravu LPS i kombinovanou dávku aplikace odmítne.              |
| Elektro          | Vidí pas. Upraví vstup LPS. Aplikace odmítne změnu šířky pasu.                                          |
| Stavba a Elektro | Aplikace po schválení provede obě úpravy společně. Jedno schválené vrácení obnoví projekt i oba výkazy. |

Návrh z ukončené relace nelze dodatečně schválit. Test používá skutečný model návrhů a simulovanou IndexedDB.

## Opakovatelnost pokládky sítí

Na syntetické desce 24 × 18 m s tabulemi 3 × 2 m a přesahem dvou ok po 150 mm proběhly dva výpočty nad samostatnými kopiemi vstupu. Výsledek byl shodný včetně poloh dílů, 95 tabulí a 56 úplných kontrol variant v každém běhu. Oba běhy prošly 64 vzorů, 24 rozložení a 72 pokusů o nářez. Časy 569 a 214 ms jsou lokální měření. Počty zahrnují opakování pro různé cíle a nedokládají globální minimum. Zobrazí je detail návrhu i MCP v `meshProposal.search`.

- `pnpm exec vitest run fixtures/foundation/large-mesh.test.ts --reporter=verbose --disableConsoleIntercept` změří aktuální časy a úplné kontroly.
- `pnpm exec vitest run apps/web/src/compute/foundation-plans.test.ts` ověří pozdní odpovědi a chyby zrušené úlohy pro síť i pásovinu.
- V `apps/web` spusťte `pnpm exec playwright test e2e/foundation.spec.ts -g 'zrušení výpočtu sítě'`. V Chromiu se na Domě A zadrží načtení skriptu Workeru, výpočet se zruší a další návrh zahodí. Uložený plán čtyř tabulí i historie zůstaly beze změny. Druhý scénář zpomalí pracovní vlákno při desátém čtení rozteče na desce 24 × 18 m. Po zrušení ověří ukončení vlákna, nový návrh 95 tabulí a prázdnou historii po zahození návrhu. Zpomalení slouží jen k synchronizaci testu.

## Zemnič se čtyřmi svorkami

V testu `čtyři svorky` v `apps/web/src/mcpComposite.test.ts` má smyčka 36 m jeden podélný spoj a jeden vývod uprostřed jiné strany. Na obou místech projekt požaduje dvě svorky SR 02. Výkres rozlišil čtyři značky a nákup vykázal 4 ks na 2 místech. Normový požadavek zůstal neověřený.

Při osách 50 a 150 mm a délce těla 40 mm končí druhá svorka na 170 mm. Po zkrácení přesahu z 200 na 160 mm se změnila kóta a vznikl konflikt na podélném spoji. Vývod zůstal stejný. Teprve schválení návrhu na vrácení obnovilo původní kóty a polohy. Výkaz i pravidla včetně původu se shodovaly s původním stavem.

## Kanalizace a odvětrání v jednom domě

Scénář `společný dům KG a radon` v `fixtures/pipework/house-kg.test.ts` spojuje oba zkušební projekty nad stejným půdorysem domu A.

- Zkrácení K1.4 o 500 mm po ose při spádu 2 % posunulo hrdla K1.4 až K1.6 včetně přechodu o 499,90 mm vodorovně a snížilo kóty dna o 9,998 mm. Odbočka K1.3 a boční větev K1.8 zůstaly na místě.
- Na nákup vycházejí stále tři trubky 160 × 3000 mm. První se neřeže, dvě další mají každá vlastní hrdlo. Zbytek z K1.4 se prodloužil o 500 mm. Výsledek odvětrání se nezměnil.
- Po odpojení druhého pole zůstalo připojené jedno ze dvou polí. Přerušená větev obsahovala jen R2.1. Sestava KG i nákup a nářez se zachovaly. Po uložení a načtení se projekt shodoval. Cesta k vyústění R1.6 sama nedokládá účinnost odvětrání.

## Vývod a pruty ztraceného bednění

V Domě A má druhá řada bednění podélné pruty P3 o průměru 12 mm. Test v Chromiu otevře uložený projekt a ověří značku i řadu u vývodu. U vodiče bez známých vnějších rozměrů očekává upozornění na kontrolu pouze po ose. Test MCP stejným postupem kontroluje první řadu před schválením, po schválení a po vrácení návrhu.

Jde o místa k prověření. U známých poloh se porovnávají osy v rozsahu výšky řady, u podélných prutů celý půdorys vyztužené řady. Pro pásek se používá obal podle úhlopříčky průřezu. Kontrola nezná přesný tvar ohybů, vyčnívající kotvení ani vnější rozměr chráničky. Nepotvrzuje odstupy ani průchodnost dutin.
