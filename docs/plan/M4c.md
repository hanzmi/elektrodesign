# M4c – automatický návrh kabelových tras zásuvek, svítidel a vypínačů

## Co už v projektu bylo a použilo se

- `Route` / `RouteNode` / `RouteEdge` a vedení kabelů `routeAll` (M4): délky, tabulka kabelů a soupis.
- Připojení prvků (`connections`) jako elektrická topologie, oddělená od geometrie tras.
- Zakázané oblasti, skladba podlahy (`conduitLayers`), `origin` / `locked` a kontrola automatiky.

## Co je trasa

Trasa je **koridor**, kterým vede libovolný počet kabelů, ne vedení jednoho obvodu. Návrh proto
hledá co nejméně koridorů: kabel má levnější cestu tam, kde už vede jiný (`reuse` v režimu), nejdelší
kabely tvoří páteř. Koridor se dělí jen v ohybu a při rozvětvení. Kolmá odbočka k prvku se jako trasa
neukládá, `routeAll` napojí kabel na nejbližší koridor kolmo a nikdy skrz stěnu.

## Jak návrh funguje

1. `corridorNet` (`@ed/geometry`): čáry v odstupu od líce stěn, osy dveří, kolmé odbočky k prvkům.
   Čára nikdy neprochází stěnou (jen povolenými dveřmi) ani zakázanou oblastí.
2. `proposeRoutes` (`@ed/electrical`): Dijkstra přes stavy (uzel, směr). Cena = délka, ohyby,
   křížení, prostupy, vedení mimo odstup od stěny, společný koridor. Váhy režimů jsou heuristika.
3. Nakreslené podlahové trasy a stoupačky jsou povolené koridory. Trasa nakreslená skrz stěnu je
   povolený prostup.
4. Výsledek zapíše `route.applyNet` (jeden krok zpět). Úsek nese `circuits` = obvody, které jím
   smí vést (společný koridor všechny navržené), aby `routeAll` vedl kabely stejně jako náhled. Po ruční úpravě úseku omezení neplatí.
5. `circuitRoutes`: délky tras a kabelu po obvodech, přívody, rezerva, prostupy, křížení.

## Rozhodnutí

- Rovinu vedení určuje přívod nastavený u kabelu nebo prvku (`cableEntry`), návrh se na ni neptá a
  nastavení nemění. Bez nastavení vede podlahou. Přívod rozvaděče platí jen pro ostatní kabely.
  Rovinu kabelu počítá `routePlanes`.
- Strop používá stejnou síť jako podlaha: mezi místnostmi interiérovými dveřmi, stěnou jen po
  nakreslené trase ve stropě.
- Nezapojené zásuvky návrh nejdřív připojí: v místnosti se zásuvkovým obvodem k nejbližší zásuvce
  (do zadaného počtu vývodů), jinak přes `proposeWiring({ only })` na volný nebo nový jistič.
  Hotová zapojení, přístroje a fáze se nemění.
- Topologie: výchozí „jak jsou zapojené“; volitelně průběžně nebo každá z rozvaděče. Ruční a
  zamčená připojení se nepřepojují, obvody se nikdy nespojí.
- Ruční a zamčené úseky respektuje návrh vždy, vypnout to nejde (pravidlo projektu).
- 200 mm je preference uživatele, ne hodnota z normy.
- Rezerva v % (`cableReserves.pct`) platí pro všechny kabely projektu.
- Návrh vede kabely všech prvků se silovým přívodem a LED (`isAutoRouted`). Nezapojené připojí
  `proposeWiring({ only })`: svítidlo za vypínač místnosti (i s ovládací vazbou), v KNX na aktor.
- Kabel k prvku na stropě vede vždy stropem; opak musí určit přívod toho
  prvku nebo kabelu.
- Ručně nakreslený kabel návrh nemění, jen ho ohlásí (`drawnCables`); do koridorů ho vrátí uživatel
  tlačítkem v panelu. Tvar kabelu zaniká s připojením, ke kterému patřil (`dropCableShape`).
- Do rozvaděče smí kabel vstoupit i zezadu skrz stěnu, na které visí, když je to kratší a za
  stěnou je místnost. Je to jediný prostup, který návrh sám udělá; vypíše se mezi prostupy.

## Omezení

- Kabely EZS návrh nevede. Datové a koaxiální vede k racku, nezapojené zásuvky do něj sám propojí
  (`proposeCabling`); bez racku ve výkresu nebo bez vybraného typu kabelu na to upozorní.
- Vedení stropem neúčtuje sestup pod nadpraží dveří (délka kabelu je bez něj).
- Model nemá potrubí podlahového vytápění ani ostatních instalací. Nahrazují ho zakázané oblasti.
- Bez skladby podlahy se vypíše upozornění; hloubka vedení se bere 0.
- Soulad s ČSN 33 2130 ed. 4 a ČSN 33 2000-5-52 ed. 2 návrh neověřuje, kontroluje ho projektant.
