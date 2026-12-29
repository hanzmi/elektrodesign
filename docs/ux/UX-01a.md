# UX-01a: výchozí stav ovládání

Podklad pro prototyp #132 a porovnání po redesignu #156. Zachycuje master `572fd95` z 28. 12. 2026.

- [inventura.md](inventura.md) – tabulka akcí, duplicity, dnešní a původní cesty, odkazy na testy a scénáře MCP
- [vychozi-stav/mereni.json](vychozi-stav/mereni.json) – naměřené hodnoty včetně jednotlivých kroků
- snímky výchozího stavu níže, všechny nad anonymním `fixtures/m4/reference.edc` nebo prázdným projektem

## Hlavní zjištění

1. **Lišty zaberou 210 až 246 px, cíl v #130 je 120 px.** V jednoduchém režimu mají 161 px a s nástrojem Stěna 265 px.
2. **Na výkres zbývá při 1280 × 900 jen 39 % okna.** Boční panely berou 570 px z 1280 px, i když v nich není nic vybraného.
3. **V Rozvaděči zmizí záložky Domů i Zobrazení.** Uložit .edc, import, exporty a MCP tam nejsou, je potřeba přejít do jiného pohledu.
4. **Kreslení tras a automatický návrh nejsou spolu.** Kabely nabízejí jen Nakreslit trasu. Navrhnout trasy je jen ve Výkresu na záložce Elektro.
5. **Klik ke stěně s kabelem zásuvku nevloží.** S vybranou položkou katalogu se místo vložení vybere kabel. Pomůže klik dál od kabelu, nápověda nástroje uvádí i Ctrl+klik.
6. **Zamčený výběr smaže klávesa Delete bez upozornění.** Šipky jeho posun odmítnou a zdivo zamčené stěny nejde uložit. Ověřeno na prvku i stěně. Zpět změnu vrátí.
7. **Nález z kontroly nevrací na původní místo.** Seznam zůstane otevřený, ale do Kabelů se uživatel musí vrátit sám. Nález místnosti, trasy a ochranné zóny seznam i zavře.
8. **Jednoduchý režim se skokem na rozvaděč změní v úplný.** Po nálezu nebo tlačítku Otevřít v pohledu Rozvaděč se objeví celá lišta a po návratu do Výkresu zase zmizí.
9. **Klávesy T a S zapnou v jednoduchém režimu Trasu a Stoupačku**, které tam nemají tlačítko. Žádné tlačítko pak není zvýrazněné.
10. **Záložka Zobrazení zůstane i mimo výkres.** V Topologii nebo Racku ukazuje přichytávání, mřížku a další volby výkresu.

## Lišty a volná plocha

Lišty jsou vše od horního okraje okna po začátek pracovní plochy. Podíl je plocha výkresu nebo pohledu vůči celému oknu. Hodnoty jsou v CSS px při zvětšení 100 %.

| Obrazovka                 | Režim      | Lišty 1280 × 900 | Plocha 1280 × 900 | Lišty 1920 × 1080 | Plocha 1920 × 1080 |
| ------------------------- | ---------- | ---------------- | ----------------- | ----------------- | ------------------ |
| Prázdný projekt           | úplný      | 210 px           | 710 × 626, 39 %   | 210 px            | 1350 × 806, 52 %   |
| Výkres po otevření        | úplný      | 210 px           | 710 × 626, 39 %   | 210 px            | 1350 × 806, 52 %   |
| Výkres, záložka Půdorys   | úplný      | 210 px           | 710 × 626, 39 %   | 210 px            | 1350 × 806, 52 %   |
| Výkres, záložka Elektro   | úplný      | 210 px           | 710 × 626, 39 %   | 210 px            | 1350 × 806, 52 %   |
| Výkres, záložka Zobrazení | úplný      | 246 px           | 710 × 590, 36 %   | 246 px            | 1350 × 770, 50 %   |
| Topologie                 | úplný      | 210 px           | 1280 × 659, 73 %  | 210 px            | 1920 × 839, 78 %   |
| KNX                       | úplný      | 218 px           | 1280 × 651, 72 %  | 210 px            | 1920 × 839, 78 %   |
| Kabely                    | úplný      | 218 px           | 1280 × 651, 72 %  | 210 px            | 1920 × 839, 78 %   |
| Rozvaděč                  | úplný      | 215 px           | 1280 × 654, 73 %  | 215 px            | 1920 × 834, 77 %   |
| Rack                      | úplný      | 210 px           | 1280 × 659, 73 %  | 210 px            | 1920 × 839, 78 %   |
| Prázdný projekt           | jednoduchý | 161 px           | 710 × 675, 42 %   | 161 px            | 1350 × 855, 56 %   |
| Výkres po otevření        | jednoduchý | 161 px           | 710 × 675, 42 %   | 161 px            | 1350 × 855, 56 %   |
| Výkres, nástroj Stěna     | jednoduchý | 265 px           | 995 × 571, 49 %   | 265 px            | 1635 × 751, 59 %   |

Patička s upozorněním má vždy 31 px, řádek podlaží ve Výkresu 33 px.

## Úlohy

Počítá se každé kliknutí od výchozí obrazovky po hotový výsledek. Volba je výběr z rozbalovací nabídky. Přepnutí je změna hlavního pohledu. Výchozí obrazovka je Výkres na záložce Domů bez výběru, u návratu z nálezu Kabely s otevřenými Kontrolami, v jednoduchém režimu Výkres s Kontrolami.

| Úloha                       | Režim      | Kliknutí | Volby | Přepnutí | Cesta                                                                                       |
| --------------------------- | ---------- | -------- | ----- | -------- | ------------------------------------------------------------------------------------------- |
| Vložit zásuvku              | úplný      | 2        | 0     | 0        | Zásuvka v katalogu → Místo u stěny                                                          |
| Vložit zásuvku              | jednoduchý | 3        | 0     | 0        | Elektro → Zásuvka v katalogu → Místo u stěny                                                |
| Přiřadit obvod zásuvce      | úplný      | 3        | 1     | 0        | Zásuvka ve výkresu → Připojit k… → Přístroj FA1 → Uložit                                    |
| Přiřadit obvod zásuvce      | jednoduchý | 3        | 1     | 0        | Zásuvka ve výkresu → Připojit k… → Přístroj FA1 → Uložit                                    |
| Navrhnout automatické trasy | úplný      | 4        | 0     | 0        | Záložka Elektro → Navrhnout trasy → Automaticky navrhnout → Použít návrh                    |
| Navrhnout automatické trasy | jednoduchý | 5        | 0     | 0        | Všechny nástroje → Záložka Elektro → Navrhnout trasy → Automaticky navrhnout → Použít návrh |
| Osvětlit místnost           | úplný      | 3        | 0     | 0        | Osvětlení → + Svítidlo → Místo v mapě                                                       |
| Osvětlit místnost           | jednoduchý | 3        | 0     | 0        | Osvětlení → + Svítidlo → Místo v mapě                                                       |
| Uložit zdivo stěny          | úplný      | 3        | 0     | 0        | Stěna ve výkresu → Zdivo a elektroinstalace → Uložit ke stěně                               |
| Uložit zdivo stěny          | jednoduchý | 3        | 0     | 0        | Stěna ve výkresu → Zdivo a elektroinstalace → Uložit ke stěně                               |
| Osadit jistič na DIN lištu  | úplný      | 2        | 0     | 1        | Rozvaděč → Jistič                                                                           |
| Osadit jistič na DIN lištu  | jednoduchý | 3        | 0     | 1        | Všechny nástroje → Rozvaděč → Jistič                                                        |
| Vypnout PoE na portu        | úplný      | 3        | 0     | 1        | Rack → Switch SW1 → PoE portu 1                                                             |
| Vypnout PoE na portu        | jednoduchý | 4        | 0     | 1        | Všechny nástroje → Rack → Switch SW1 → PoE portu 1                                          |
| Exportovat výkres PDF       | úplný      | 2        | 0     | 0        | Výkresy podlaží → Export PDF                                                                |
| Exportovat výkres PDF       | jednoduchý | 2        | 0     | 0        | Výkres PDF → Export PDF                                                                     |
| Spustit kontrolu            | úplný      | 1        | 0     | 0        | Kontroly                                                                                    |
| Spustit kontrolu            | jednoduchý | 1        | 0     | 0        | Kontroly                                                                                    |
| Projít nález a vrátit se    | úplný      | 2        | 0     | 2        | Nález FA1 bez proudu → Kabely                                                               |
| Projít nález a vrátit se    | jednoduchý | 2        | 0     | 2        | Nález FA1 bez proudu → Výkres                                                               |

Přiřazení obvodu začíná nepřipojenou zásuvkou. Úloha PoE vypíná PoE na portu 1 switche SW1, který ho má v ukázce zapnuté.

### Chybná odbočení

Jde o věrohodná místa v úplném režimu, kde uživatel může akci čekat, ale není tam. Skript každé otevře a nepřítomnost ověří. **Nejde o pozorování uživatelů**, jejich skutečné chyby ukáže až zkouška prototypu v #132.

| Úloha                       | Kde akce chybí                             |
| --------------------------- | ------------------------------------------ |
| Vložit zásuvku              | Rozvaděč                                   |
| Přiřadit obvod zásuvce      | Rozvaděč → Obvody, Topologie               |
| Navrhnout automatické trasy | Kabely, Topologie, Postup projektu → Trasy |
| Osvětlit místnost           | Záložka Elektro, Rozvaděč                  |
| Uložit zdivo stěny          | Záložka Půdorys → Stěna                    |
| Osadit jistič na DIN lištu  | Katalog                                    |
| Vypnout PoE na portu        | Datový rozvaděč ve výkresu                 |
| Exportovat výkres PDF       | Rozvaděč, Záložka Půdorys                  |

K tomu patří bod 5 výše: klik na kabel při vkládání zásuvky.

## Okrajové stavy

| Stav            | Chování                                                                                                                                                                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prázdný projekt | Všechna tlačítka na Domů jsou aktivní. Soupis, schémata a dokumentace jen ohlásí, že není co exportovat. V Rozvaděči je všech 26 přístrojů neaktivních a založení odkazuje zpět do katalogu. Topologie, KNX, Kabely a Rack ukážou prázdný stav. |
| Více podlaží    | Přepínač je jen ve Výkresu a v 3D. Zvolené podlaží přežije přechod do jiných pohledů. Osvětlení na podlaží bez místnosti jen vyzve k jejímu vytvoření.                                                                                          |
| Zamčený výběr   | Pole i tlačítka zůstávají aktivní. Posun šipkou skončí chybou, uložení zdiva je neaktivní, Delete výběr smaže. Místní nabídka nabízí totéž co u odemčeného.                                                                                     |

## Porovnání s mapou MCP a testy

Každý scénář z `tools/mcp/scenarios.ts` má v inventuře aspoň jednu akci a všechna tlačítka lišty z mapy se našla. Sporné položky:

- Opraveno: `editor/SlidingPanels.tsx` byl v mapě u scénáře Rozvaděč, upravuje ale dílce posuvných dveří a oken. Teď patří ke scénáři Stěny a otvory.
- Opraveno: mezi výstupy chybělo stažení kladečského plánu CSV, serveru MCP a snímku v hlášení chyby. Kontrola pokrytí hledala jen `downloadBytes` a tisk, teď počítá i vlastní odkazy ke stažení.
- Opraveno: `preview_gui` neuměl kliknout na 3D, Osvětlení ani přepnutí režimu. Moje stavby, Stavební deník a Celkový soupis zůstávají zavřené, protože vedou k ostatním stavbám, deníku a fakturám. Deník a faktury mají v MCP zvláštní souhlas, soupis a ceny vrací `bill_of_materials` a `cost_report`.
- Přepnutí režimu, vyhledávání v katalogu a sbalení panelů nemají v MCP vlastní scénář. Jde o stav obrazovky, v inventuře odkazují na nejbližší scénář.

Testy navigace (`navigation`, `workspace-navigation`, `view-switches`, `view-workflow`, `keyboard-workflow`) hlídají přepínání pohledů, záložky a zkratky. Počty kliknutí, návrat z nálezu ani zmizení Domů v Rozvaděči nehlídá žádný. Akce, které v e2e nemají test, vypisuje konec [inventury](inventura.md#akce-bez-testu-v-gui). Test u akce znamená, že její obrazovkou prochází, ne že ověřuje každé pole.

## Snímky

| Obrazovka                   | Soubor                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Výkres, úplný režim         | [1280](vychozi-stav/vykres-full-1280.png), [1920](vychozi-stav/vykres-full-1920.png)                                                 |
| Výkres, jednoduchý režim    | [1280](vychozi-stav/vykres-basic-1280.png), [1920](vychozi-stav/vykres-basic-1920.png)                                               |
| Prázdný projekt, úplný      | [1280](vychozi-stav/prazdny-full-1280.png), [1920](vychozi-stav/prazdny-full-1920.png)                                               |
| Prázdný projekt, jednoduchý | [1280](vychozi-stav/prazdny-basic-1280.png), [1920](vychozi-stav/prazdny-basic-1920.png)                                             |
| Topologie, KNX, Kabely      | [Topologie](vychozi-stav/topology-full-1280.png), [KNX](vychozi-stav/knx-full-1280.png), [Kabely](vychozi-stav/cables-full-1280.png) |
| Rozvaděč, Rack              | [Rozvaděč](vychozi-stav/panel-full-1280.png), [Rack](vychozi-stav/rack-full-1280.png)                                                |

## Jak měření zopakovat

```sh
pnpm --filter @ed/web build
pnpm perf:ux ../ux-po-zmene
```

Parametr je složka pro výsledky. Bez něj skript přepíše výchozí stav v `docs/ux/vychozi-stav`, proto při porovnání zadejte jinou. Skript otevře ukázku v samostatných oknech Chromia, úlohy provede a u každé ověří výsledek. Trvá asi 20 s. Když se po redesignu změní cesta k akci, upravte kroky v `apps/web/perf/ux-baseline.mjs`.

Inventura se udržuje v `tools/ux/actions.ts`. `pnpm ux:docs` z ní vytvoří tabulku. Test `tools/ux/inventory.test.ts` spadne, když ovládací prvek zmizí nebo když nová obrazovka nemá akci. Nové pole v už zařazeném souboru spadne pod jeho hlavní akci a test na něj neupozorní.
