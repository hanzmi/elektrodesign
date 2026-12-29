# UX-08c: Srovnání před redesignem a po něm

Stejná měření a úlohy jako ve [výchozím stavu](UX-01a.md), nad stejnou referenční stavbou a ve stejných oknech. Zopakuje je `pnpm perf:ux`, hodnoty jsou v [mereni.json](UX-08c/mereni.json).

## Rozhodnutí

**Schváleno vlastníkem 29. 12. 2026, přechod na nové ovládání je uzavřený.** Lišty, počty kliknutí i dostupnost funkcí odpovídají cílům z #130. Zkouška s uživatelem odhalila dva nedostatky, oba jsou opravené.

## Cíle z #130

| Cíl                                             | Výsledek                                                                                                             |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Horní lišty nejvýš 120 px                       | Splněno: 82 až 120 px na všech obrazovkách, dřív 161 až 265 px                                                       |
| Běžná akce nejvýš dvě kliknutí od své oblasti   | Splněno u všech měřených úloh. Počítá se otevření nástroje, ne vyplnění hodnot                                       |
| Související modul z výběru jedním kliknutím     | Splněno, hlídá test `related`                                                                                        |
| Každá funkce má dohledatelné místo              | Splněno: [inventura](inventura.md) a v aplikaci Nápověda → Kde to je teď                                             |
| Oba režimy mají stejné názvy a údaje            | Oblasti, vlastnosti i data jsou společné. V jednoduchém režimu se nástroj Prvek jmenuje Elektro a Otvor Dveře a okna |
| Data, MCP, schvalování, zámky a vracení zůstaly | Splněno, viz [UX-08b](UX-08b.md)                                                                                     |

## Lišty a volná plocha při 1280 × 900

| Obrazovka               | Režim      | Lišty před | Lišty po | Plocha před | Plocha po |
| ----------------------- | ---------- | ---------- | -------- | ----------- | --------- |
| Výkres                  | úplný      | 210 px     | 120 px   | 39 %        | 44 %      |
| Výkres, volby Zobrazení | úplný      | 246 px     | 120 px   | 36 %        | 44 %      |
| Topologie               | úplný      | 210 px     | 120 px   | 73 %        | 83 %      |
| KNX, Kabely             | úplný      | 218 px     | 120 px   | 72 %        | 83 %      |
| Rozvaděč                | úplný      | 215 px     | 120 px   | 73 %        | 83 %      |
| Rack                    | úplný      | 210 px     | 82 px    | 73 %        | 87 %      |
| Výkres                  | jednoduchý | 161 px     | 120 px   | 42 %        | 44 %      |
| Výkres, nástroj Stěna   | jednoduchý | 265 px     | 120 px   | 49 %        | 61 %      |

Boční panely jde navíc sbalit, měří se s oběma otevřenými.

## Úlohy

| Úloha                       | Kliknutí v úplném režimu | Kliknutí v jednoduchém | Přepnutí pohledu v úplném | Rolování |
| --------------------------- | ------------------------ | ---------------------- | ------------------------- | -------- |
| Vložit zásuvku              | 2 → 2                    | 3 → 3                  | 0 → 0                     | 0 → 0    |
| Přiřadit obvod zásuvce      | 3 → 3                    | 3 → 3                  | 0 → 0                     | 0 → 0    |
| Navrhnout automatické trasy | 4 → 4                    | 5 → 7                  | 0 → 2                     | 0 → 0    |
| Osvětlit místnost           | 3 → 3                    | 3 → 3                  | 0 → 0                     | 0 → 0    |
| Uložit zdivo stěny          | 3 → 3                    | 3 → 3                  | 0 → 0                     | 0 → 0    |
| Osadit jistič na DIN lištu  | 2 → 2                    | 3 → 5                  | 1 → 1                     | 0 → 0    |
| Vypnout PoE na portu        | 3 → 3                    | 4 → 6                  | 1 → 1                     | 1 → 1    |
| Exportovat výkres PDF       | 2 → 2                    | 2 → 2                  | 0 → 0                     | 0 → 0    |
| Spustit kontrolu            | 1 → 1                    | 1 → 1                  | 0 → 0                     | 0 → 0    |
| Projít nález a vrátit se    | 2 → 3                    | 2 → 3                  | 2 → 1                     | 0 → 0    |

- **Trasy** se teď navrhují ze Zapojení. Kdo zůstane ve Výkresu na záložce Elektro, nepřepíná.
- **Tři úlohy v jednoduchém režimu** jsou o dvě kliknutí delší, protože potřebují úplný režim a jeho přepínač je v Domů → Nastavení. Přepíná se jednou, volba zůstane.
- **Nález** je o kliknutí delší, protože stejné nálezy se sbalují do skupiny. Zpět vede rovnou na seznam a stejný nález, ne jen do pohledu.

### Chybná první volba

Z 13 míst, kde akce před redesignem chyběla a uživatel ji tam mohl čekat, ji dnes mají čtyři: automatické trasy v Kabelech a Topologii, osvětlení u záložky Elektro a export PDF u záložky Půdorys.

## Co srovnání odhalilo

| Závažnost | Problém                                                                  | Výsledek                                                                                  |
| --------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Vysoká    | Topologie velkého domu se otevírala přes 11 s, i před redesignem         | Opraveno, pod 1 s                                                                         |
| Střední   | Export výkresu PDF se v úplném režimu prodloužil ze 2 na 4 kliknutí      | Opraveno: Výkres PDF je ve Výkresu na obou záložkách i v hledání                          |
| Střední   | Klik s vybranou zásuvkou přesně na kabel vybere kabel, zásuvku nevloží   | Ponecháno, protože tak jde kabel rovnou zalomit. Opraven Ctrl+klik, který má vkládat vždy |
| Střední   | Po posunu výkresu se aplikace na okamžik zastavila a někdy vybrala prvek | Opraveno, hlídá test                                                                      |
| Nízká     | Dlouhé tabulky portů potřebují rolování k PoE prvního portu              | Beze změny proti výchozímu stavu                                                          |
| Nízká     | Postup projektu → Trasy zapne ruční kreslení, ne automatický návrh       | Ponecháno, návrh je v Zapojení i ve Výkresu                                               |
| Nízká     | Popisky hustě rozmístěných prvků se při velmi malém měřítku překrývají   | Ponecháno, viz [UX-08a](UX-08a.md)                                                        |

Odstraněné jsou nepoužívané styly přepínačů, záložek nápovědy a tlačítek 3D a 23 textů bez použití.

## Stavonaut

Logo, hlavička a výkres jsou na snímcích níže. Podobu PDF a tisku, přechod ze starší verze a seznam záměrně ponechaných technických názvů popisuje [UX-B4](UX-B4.md). Nový výskyt původního názvu ve zdrojích hlídá test. Založení nové stavby a návrat do rozpracovaného staršího souboru ověřily testy `start-project` a `project-file` a zkouška ve stejném profilu v [UX-08b](UX-08b.md).

| Obrazovka              | Před                                                                                                                                 | Po                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Výkres, úplný          | [1280](vychozi-stav/vykres-full-1280.png), [1920](vychozi-stav/vykres-full-1920.png)                                                 | [1280](UX-08c/vykres-full-1280.png), [1920](UX-08c/vykres-full-1920.png)                                           |
| Výkres, jednoduchý     | [1280](vychozi-stav/vykres-basic-1280.png), [1920](vychozi-stav/vykres-basic-1920.png)                                               | [1280](UX-08c/vykres-basic-1280.png), [1920](UX-08c/vykres-basic-1920.png)                                         |
| Prázdný projekt        | [1280](vychozi-stav/prazdny-full-1280.png)                                                                                           | [1280](UX-08c/prazdny-full-1280.png)                                                                               |
| Topologie, KNX, Kabely | [Topologie](vychozi-stav/topology-full-1280.png), [KNX](vychozi-stav/knx-full-1280.png), [Kabely](vychozi-stav/cables-full-1280.png) | [Topologie](UX-08c/topology-full-1280.png), [KNX](UX-08c/knx-full-1280.png), [Kabely](UX-08c/cables-full-1280.png) |
| Rozvaděč, Rack         | [Rozvaděč](vychozi-stav/panel-full-1280.png), [Rack](vychozi-stav/rack-full-1280.png)                                                | [Rozvaděč](UX-08c/panel-full-1280.png), [Rack](UX-08c/rack-full-1280.png)                                          |

## Zkouška s uživatelem

Provedl vlastník 29. 12. 2026 na vlastní stavbě a výsledek schválil. Průběh jednotlivých kroků se nezapisoval, jen nálezy níže. Zadání zkoušky:

1. Otevřete svou stavbu.
2. Přidejte zásuvku do vybrané místnosti a připojte ji na obvod.
3. Najděte, co aplikace vytýká, a jednu věc opravte. Vraťte se k seznamu.
4. Zjistěte cenu materiálu té místnosti.
5. Uložte výkres podlaží do PDF.
6. Vraťte se tam, kde jste začali.

### Nálezy ze zkoušky

| Datum        | Nález                                                                      | Výsledek                                                                                                                                                 |
| ------------ | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 29. 12. 2026 | V jednoduchém režimu chybí automatický návrh zapojení a kabelových tras    | Opraveno: Navrhnout zapojení a Navrhnout trasy jsou přímo na liště Výkresu. Automatické trasy jsou na tři kliknutí místo sedmi, která uvádí tabulka výše |
| 29. 12. 2026 | Z jednoduchého režimu nejde přepnout, volba je schovaná v Domů → Nastavení | Opraveno: tlačítko Všechny nástroje je vpravo na liště Výkresu                                                                                           |
