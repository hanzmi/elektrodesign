# Vzduchotechnika, voda, kanalizace a závlaha

## Jak rozvod nakreslit

1. Nástroj **Trasa**, v možnostech zvolte, co trasa vede, a zadejte vnější a vnitřní průměr. Odbočku začněte v uzlu potrubí.
2. Nástroj **Zařízení TZB** (záložka Půdorys) vloží jednotku, vyústku, zařizovací předmět, ohřívač, ventil nebo postřikovač.
3. U zařízení zadejte návrhový průtok a výšku napojení. Přípojka se napojí na nejbližší uzel stejného média do 300 mm, ve stejném podlaží.
4. **Kontrola rozvodů** ukáže nálezy se skokem, bilanci vzduchu, průtoky, rychlosti, spády, závlahové zóny a soupis.

## Dimenzování vody a vzduchu

**Kontrola rozvodů → Dimenzování.** Pro vodu, závlahu a vzduch zadejte podklady ze zdroje, který uvedete:

- řadu trubek jako vnější/vnitřní průměr (`16/12; 20/15,4`), u vzduchu stačí jedno číslo,
- nejvyšší rychlost, drsnost stěny a násobek na místní odpory (kolena, tvarovky, armatury),
- přetlak v přípojce, před výtokem a ztrátu ohřívače nebo ventilu v kPa; u vzduchu externí tlak jednotky a ztrátu vyústky v Pa.

Aplikace žádnou z hodnot nedoplňuje. Bez řady a rychlosti nenavrhne průměr, bez drsnosti, násobku a vnitřního průměru trasy nespočítá ztrátu a u řádku napíše, co chybí.

- **Průměry tras:** nejmenší trubka z řady, ve které průtok nepřekročí zadanou rychlost. Předem vybrané jsou jen trasy bez průměru, ostatní zaškrtnete. **Použít průměry** je jeden krok Zpět. Trasu se zamčeným úsekem návrh nemění.
- **Tlak u výtoků:** od přetlaku v přípojce se odečte přetlak před výtokem, výška, ohřívač nebo ventil a ztráta celé cesty. Teplá voda počítá i studené potrubí k ohřívači.
- **Vzduch:** ztráta cesty od jednotky k vyústce, o kolik kratší cesty přiškrtit, a ztráta přívodu a odvodu proti externímu tlaku jednotky.

## Co se počítá

| Údaj             | Jak                                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- |
| Průtok úseku     | součet návrhových průtoků za úsekem, bez současnosti; vzduch m³/h, kapaliny l/min                                   |
| Ohřívač, ventil  | potřebu studené vody převezme z teplé vody nebo ze závlahové větve                                                  |
| Rychlost         | výpočtový průtok děleno průřez podle vnitřního průměru; bez něj se nepočítá                                         |
| Výpočtový průtok | u vody podle volby součet, nebo √Σq² pro obytné budovy (ČSN 75 5455); závlaha a vzduch vždy součet                  |
| Tlaková ztráta   | Darcy–Weisbach a Colebrook, krát zadaný násobek na místní odpory; voda 10 a 55 °C, vzduch 20 °C                     |
| Spád kanalizace  | ve směru k napojení; protispád se hlásí vždy, malý spád jen proti hodnotě zadané projektantem                       |
| Bilance vzduchu  | přívod a odvod po místnostech a celkem                                                                              |
| Závlahová zóna   | větev za ventilem proti dostupnému průtoku přípojky; ventil jde přiřadit k ovládajícímu prvku                       |
| Soupis           | délky včetně stoupaček a přípojek, kolena, T-kusy, kříže, redukce, záslepky a zařízení; jde i do rozpočtu a exportu |

Prostupy a kolize potrubí se stavbou a kabely hlídá [společný model stavby](prostor.md).

## Tisk

**Domů → Exporty → Výkres podlaží**, pole **Obsah**: voda a kanalizace, topení, větrání, uzemnění a hromosvod, nebo koordinační výkres se všemi profesemi. Stejná volba platí pro PDF, SVG i DXF, v DXF má každá profese vlastní vrstvu.

- Potrubí má barvu a druh čáry podle média a popis se zkratkou a vnějším průměrem, kanalizace i spád se šipkou po spádu, větrání průtok.
- Chybějící průměr ani průtok se nedoplňuje. Popis krátkého úseku, který by zakryl jiný text, se vynechá.
- Potrubí je osa, skutečnou šířku ani výšku výkres neukazuje. U podlahového topení uvede rozteč a počet okruhů, smyčky nekreslí.
- Zkratky a čáry vysvětluje legenda, neodkazují na žádnou normu.

## Co se nepočítá

- Hluk, hygiena vody, tepelné ztráty potrubí a dimenze kanalizace. Limity rychlosti a spádu aplikace nenavrhuje, určí je projektant.
- Součinitele jednotlivých tvarovek a křivka ventilátoru; místní odpory zahrnuje jen zadaný násobek.
- Souběh pro jiné než obytné budovy.
- Smyčka: rozdělení průtoku z geometrie neplyne, proto se jen ohlásí.
- Průtok cirkulace teplé vody.
- Kolize těles zařízení se stavbou a zařízení ve 3D.
- Přechody, revizní kusy, kotvení a izolace v soupisu.
