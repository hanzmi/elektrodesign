# Tepelné ztráty, vytápění a zdroj tepla

Okno **Tepelné ztráty** je na záložce Půdorys. Hodnoty zadává uživatel a u konstrukcí k nim píše zdroj. Chybějící vstup aplikace ohlásí a ztrátu nechá prázdnou, nic nedoplňuje.

## Ztráta místnosti

- **Prostup:** U × plocha × rozdíl teplot. Plochy vycházejí z vnitřního obrysu a světlé výšky, otvory se odečtou. Stěna k jiné místnosti počítá s její teplotou, ostatní s venkovní.
- **Přirážka na tepelné mosty** se přičte k U obálky. Výpočet bere vnitřní rozměry, vnější kouty proto pokrývá jen tato přirážka.
- **Podlaha nejnižšího a strop nejvyššího podlaží** se počítají vždy, ostatní jen po zadání. Teplotu za konstrukcí (zemina, nevytápěný prostor) zadejte zvlášť.
- **Větrání:** 0,335 Wh/m³K × průtok × rozdíl teplot (vzduch 20 °C, 1,2 kg/m³, 1005 J/kgK). Přívodní vyústky v místnosti se přičtou se zadanou účinností rekuperace.

## Součinitel U ze skladby

U konstrukce buď zadáte se zdrojem, nebo ho okno spočítá ze skladby (sloupec **Ze skladby**). Ručně zadané U má přednost.

- Vrstvy se řadí od interiéru ven. Stěna, která má vrstvy nebo tvárnici ve výkresu, je použije sama; první úpravou vznikne vlastní skladba jen pro výpočet.
- Vodivost λ se zadává jednou u materiálu v tabulce **Materiály**, vždy se zdrojem. Bez ní zůstane U prázdné a okno materiál jmenuje.
- Uzavřená vzduchová mezera má pevný odpor R. Vrstva s krokvemi nebo sloupky má výztuhu a její podíl na ploše, odpor je průměr horní a dolní meze. Pro kovové profily to neplatí, U zadejte ručně.
- Za konstrukcí je venkovní vzduch, zemina, nebo místnost. Okno to odhadne podle polohy a jde to změnit.
- Původ odporů při přestupu tepla je v [přehledu norem](OVERENI-NOREM.md).

## Podlahové vytápění

- Rozdělovač vložte nástrojem Zařízení TZB. **Návrh** vybere nejřidší rozteč z tabulky výrobce, která ztrátu pokryje, a nejbližší rozdělovač. Místnosti se zadáním, s radiátorem a zamčené nemění.
- Délka trubky je plocha dělená roztečí plus přívod. Okruhů je tolik, aby žádný nepřekročil zadanou největší délku; mají stejnou délku.
- Přívod se odhadne pravoúhle od rozdělovače ke středu místnosti tam i zpět, jde přepsat přes MCP (`leadM`).
- Průtok vychází ze ztráty místnosti a rozdílu teplot vody. Tlaková ztráta je tření v hladké trubce (64/Re, Blasius) s vlastnostmi vody při střední teplotě.
- **Přiškrtit** ukazuje, kolik má ventil okruhu přidat, aby měly všechny okruhy rozdělovače stejnou ztrátu.

## Radiátory

- Záložka **Radiátory** v okně Tepelné ztráty. Zadejte teploty soustavy, jmenovité teploty a typy z katalogu výrobce s výkonem a teplotním exponentem. Aplikace žádný typ nenabízí.
- Radiátor vložte nástrojem Zařízení TZB. Patří do místnosti, ve které leží, typ jde zvolit v okně i ve vlastnostech.
- **Výkon** = jmenovitý výkon × (rozdíl teplot / jmenovitý rozdíl)^exponent. Rozdíl je aritmetický, při podílu (zpátečka − místnost) / (přívod − místnost) pod 0,7 logaritmický.
- **Pokrytí ztráty:** nejdřív podlaha do svého výkonu, zbytek radiátory podle výkonu. Podle toho vychází i průtok a okruhy podlahy.
- **Navrhnout typy** vybere radiátorům bez typu nejmenší typ, který pokryje jejich díl ztráty, jinak největší. Zadané a zamčené nemění.

## Zdroj tepla

- **Výkon** zadejte podle venkovní teploty z podkladů tepelného čerpadla, u kotle stačí jeden bod. Mimo zadané body se neodhaduje.
- **Bivalence** je venkovní teplota, pod kterou zdroj sám nestačí. Potřeba klesá přímkou od ztráty domu při návrhové teplotě k nule při střední vnitřní teplotě.
- **Teplo na vytápění za rok** = 24 × ztráta × počet dnů × (vnitřní − střední venkovní) / (vnitřní − návrhová venkovní) × opravný součinitel. Bez zadání je součinitel 1.
- **Teplá voda** = denní litry × 4186 J/kgK × ohřátí × 365 dnů. **Spotřeba zdroje** je součet děleno roční topný faktor nebo účinnost.
- **Zásobník a nádrž:** doba ohřevu výkonem zdroje a doba, po kterou nádrž pokryje ztrátu, obojí při návrhové venkovní teplotě.

## Co výpočet neobsahuje

- Zátop, vnitřní a solární zisky, tepelnou setrvačnost a teplo do podlahy pod trubkou.
- Kondenzaci ve skladbě, větrané mezery, kotvy a požadavky ČSN 73 0540-2.
- Místní ztráty v obloucích, rozdělovači a ventilech.
- Potrubí k radiátorům, oběhové čerpadlo, expanzní nádobu, odmrazování a hluk venkovní jednotky.
- Příkon na teplou vodu v potřebném výkonu zdroje a cenu energie.
- Rozdělení teploty zeminy podle ČSN EN ISO 13370 a teplotu povrchu podlahy.

Výsledek slouží pro návrh a porovnání variant. Nenahrazuje výpočet podle ČSN EN 12831 ani návrh výrobce systému.

## Porovnání s projektem vytápění

Prosinec 2026, skutečný přízemní dům (152 m² počítaných místností) s projektem od projektanta podle ČSN EN 12831. Součinitele U, teploty, plochy okruhů, rozteče a spád 36/29 °C jsou z projektu. **Projekt neuvádí výměnu vzduchu, teplotu pod podlahou, tepelné mosty ani U příček.** Pro porovnání se vzala výměna 0,5 za hodinu bez rekuperace, pod podlahou venkovní teplota, mosty 0 a příčky 2 W/m²K. Nejde o hodnoty z normy a aplikace je nenabízí.

| Veličina                         | Odchylka aplikace od projektu                  |
| -------------------------------- | ---------------------------------------------- |
| Ztráta celého domu               | +3,9 %, při 5 °C pod podlahou −7,0 %           |
| Zádveří, technická místnost      | +1 a +4 %                                      |
| Pokoje, ložnice, pracovna        | −14 až +9 %                                    |
| Obývací pokoj s kuchyní          | +20 %                                          |
| Koupelny                         | −32 a −31 %                                    |
| Průtok všech okruhů              | +5 % proti součtu okruhů                       |
| Průtok do jednotlivých místností | −21 až +63 %                                   |
| Délka trubky včetně přívodů      | +6 až +11 % podle zadané největší délky okruhu |
| Počet okruhů                     | 11 až 13, projekt 12                           |

- **Tepelné mosty** 0,05 W/m²K by ztrátu při stejném zadání zvedly na +17 %. Výsledek na nezadaných vstupech závisí víc než na metodě.
- **Obývací pokoj:** projekt uvádí u posuvného portálu dvě různá U, použilo se horší.
- **Koupelny** mají v projektu vyšší ztrátu, důvod v něm není. Může to být větší větrání.
- **Průtoky místností** se liší, protože aplikace počítá stejný spád pro všechny okruhy. Rozdělení mezi okruhy proto nastavte podle projektu.
- **Trubka** vychází delší, protože přívod vede ke středu místnosti a jeho část už je v ploše okruhu.
- **Tlakové ztráty okruhů** projekt neuvádí, jen ztrátu celé soustavy. Ověřené proto nejsou.
