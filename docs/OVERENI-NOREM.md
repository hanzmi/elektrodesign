# Rozsah kontrol norem v aplikaci Stavonaut

Ověřeno v katalogu ČAS 12. 12. 2026. Katalog dokládá označení, edici a existenci změn a oprav, nikoli výklad jejich požadavků. Žádné nové limity ani znění článků nebyly z katalogových údajů odvozeny.

| Oblast                                    | Oficiální zdroj                                                                                                                                                                       | Co aplikace dokládá / nedokládá                                                                                                                                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zásuvkové obvody a chrániče               | [ČSN 33 2000-4-41 ed. 3, Z1 a Z2](https://seznamcsn.agentura-cas.cz/Detailnormy.aspx?k=503882)                                                                                        | Dílčí kontrola evidovaných chráničů. Nález upozorňuje na problém v modelu; chybějící hodnota nebo prázdný seznam nálezů nedokládá ochranu před úrazem.                                                                                               |
| Vnitřní rozvody, obvody a instalační zóny | [ČSN 33 2130 ed. 4, Opr. 1](https://seznamcsn.agentura-cas.cz/Detailnormy.aspx?k=520530)                                                                                              | Profil eviduje nevyplněné parametry. Projektové hodnoty a orientační předvolby nejsou ověřené normové hodnoty. Úbytek napětí se počítá podle vzorců a konduktivity z přílohy E opravy 1, výchozí mez 3 % pro osvětlení a 5 % pro ostatní jde změnit. |
| Prostory s vanou nebo sprchou             | [ČSN 33 2000-7-701 ed. 3, Z1 a Opr. 1](https://seznamcsn.agentura-cas.cz/Detailnormy.aspx?k=521575)                                                                                   | Nastavení samostatných obvodů ovlivňuje automatický návrh, neověřuje zóny, přípustnost osazení ani shodu výsledného projektu.                                                                                                                        |
| Vedení tras a výběr kabelu                | [ČSN 33 2000-5-52 ed. 2, Z1 až Z4](https://seznamcsn.agentura-cas.cz/Detailnormy.aspx?k=89336)                                                                                        | Koordinace Ib ≤ In ≤ Iz s výchozími tabulkami z veřejného přetisku IEC 60364-5-52, které jde nahradit. Původ hodnot je níže.                                                                                                                         |
| Ochrana před přepětím                     | [ČSN 33 2000-4-443 ed. 3](https://seznamcsn.agentura-cas.cz/Detailnormy.aspx?k=501145)                                                                                                | Předběžné upozornění na chybějící SPD v modelu. Pouhá přítomnost SPD nedokládá splnění normy. Předjištění, zkratová odolnost a koordinace se porovnávají jen s údaji výrobce.                                                                        |
| Revize                                    | [Nařízení vlády č. 190/2022 Sb.](https://e-sbirka.gov.cz/sb/2022/190), [ČSN 33 2000-6 ed. 2, oprava ČAS](https://seznamcsn.agentura-cas.cz/soubory/opravy/33/501748/Zmeny/504829.pdf) | Matice není revizní zpráva. Aplikace neprovádí měření, zkoušky ani revizi zařízení.                                                                                                                                                                  |

## Původ výchozích hodnot pro dimenzování

Text ČSN 33 2000-5-52 ed. 2 ani ČSN 33 2130 ed. 4 jsme neměli. Hodnoty dohledané 27. 12. 2026 na žádost uživatele jsou z veřejných druhotných zdrojů a před použitím v projektu je třeba je ověřit v normě.

- **Mez úbytku 3 % osvětlení, 5 % ostatní, od počátku instalace:** [Elektrika.cz k ČSN 33 2000-5-52 ed. 2](https://elektrika.cz/data/clanky/nova-norma-csn-33-2000-5-52-ed-2-1-cast), [Electrical Installation Guide, tab. G.52.1](https://www.electrical-installation.org/enwiki/Maximum_voltage_drop_limit). Že ČSN 33 2130 ed. 4 dělí mez stejně na osvětlení a ostatní, popisuje [BOZPprofi](https://www.bozpprofi.cz/33/nova-csn-33-2130-ed-4-elektricke-instalace-nizkeho-napeti-vnitrni-elektricke-rozvody-z-hlediska-zvysenych-pozadavku-na-bezpecnost-uniqueidgOkE4NvrWuOKaQDKuox_Z_1HtWz2QvxJzGD3lVXrFv4/), čísla ale neuvádí. Starší ed. 2 měla od rozvaděče za elektroměrem 2 % světla, 3 % topidla a vařidla, 5 % ostatní ([TZB-info](https://elektro.tzb-info.cz/normy-a-pravni-predpisy-elektrotechnika/8039-pozadavky-na-vnitrni-elektricke-rozvody-podle-csn-33-2130-ed-2-3-dil)).
- **Dovolené proudy, způsoby uložení a seskupení:** tab. A.52.3, B.52.2 až B.52.5, B.52.10, B.52.12 a B.52.17 podle [přetisku Top Cable](https://www.topcable.com/topmatic/data/en.pdf). Hodnoty B.52.4 (Cu 1,5–120 mm², Al 2,5–120 mm²) souhlasí s [Electrical Installation Guide](https://www.electrical-installation.org/enwiki/General_method_for_cable_sizing), ostatní jsme porovnali se zjednodušenou tab. C.52.1 od [výrobce Kabex](https://www.vyrobcikabelu.cz/wp-content/uploads/2020/04/dimenzovani-instalacnich-kabelu.pdf) podle ČSN.
- **Součinitel teploty:** tab. B.52.14 podle Electrical Installation Guide; hodnoty do 55 °C souhlasí s Kabexem.
- **Přiřazení uložení v aplikaci k metodě** (drážka C, trubka, lišta a stoupačka B2, žlab C, SDK A2) je naše volba podle tab. A.52.3, u nejednoznačných uložení ta méně příznivá.

## Soudobost, fáze a hlavní jistič

- **Součinitele soudobosti nemají výchozí hodnotu.** Text ČSN 33 2130 ed. 4 jsme neměli. Zadává je uživatel se zdrojem, bez nich se počítá plný příkon.
- **Typy zatížení zásuvek** (`SOCKET_LOADS`) jsou naše orientační odhady běžných spotřebičů, ne hodnoty z normy ani od výrobců.
- **Proud hlavního jističe:** P / 230 jednofázově a P / (400 · √3) třífázově podle [cenového rozhodnutí ERÚ účinného od 1. 1. 2025, příloha č. 1](https://eru.gov.cz/sites/default/files/obsah/prilohy/creru2025nnuz250611.docx). ERÚ počítá s účiníkem 1, aplikace dělí i zadaným účiníkem. Z fázového napětí 230 V vychází proud o 0,4 % vyšší než ze sdruženého 400 V.
- **Řada 6 až 125 A, charakteristika B:** [Připojovací podmínky NN ČEZ Distribuce, 23_28-0013r03](https://www.cez.cz/webpublic/file/edee/2024/03/23_28-0013r03_pripojovaci-podminky_nn_komplet.pdf), kap. 9.1 s odkazem na ČSN EN 60898-1. Tamtéž je kontrolní bod testu: jistič 1×25 A pro soudobý příkon do 5,5 kW. Podmínky jiných distributorů jsme neověřovali.
- **Mezní nesymetrie fází** zůstává v profilu nevyplněná.
- Příklad domu s garáží v testu je náš ruční výpočet, ne převzatý projekt.

## Ochrany a podmínky odpojení

Texty ČSN 33 2000-4-41, 4-43, 5-534, 33 2000-6 ani ČSN EN 60909-0 jsme neměli. Hodnoty dohledané 28. 12. 2026 jsou z veřejných druhotných zdrojů.

- **Podmínka Zs · Ia ≤ U0** a nejdelší časy 0,4 s (koncové obvody, 230 V) a 5 s (ostatní): [Electrical Installation Guide, TN system](https://www.electrical-installation.org/enwiki/TN_system_-_Principle).
- **Mžiková spoušť 5, 10 a 20 × In** pro B, C, D jako horní mez: [Electrical Installation Guide](https://www.electrical-installation.org/enwiki/Fundamental_characteristics_of_a_circuit-breaker).
- **Rezistivita při 20, 70 a 90 °C:** [Electrical Installation Guide, obr. G38](https://www.electrical-installation.org/enwiki/3-phase_short-circuit_current_%28Isc%29_at_any_point_within_a_LV_installation). Hodnota za tepla je pro dovolenou provozní teplotu, ne pro konec zkratu.
- **Součinitel napětí 0,95 a 1,1:** druhotné výklady IEC 60909 z vyhledávání, znění normy jsme neviděli. Ve výpočtu smyčky je 0,95 naše zpřísnění, samotná podmínka ho neobsahuje.
- **Mez pro měření 2/3 · U0 / Ia:** výklad přílohy C ČSN 33 2000-6 z vyhledávání. Stejný poměr 1,5 používáme i pro měření v hlavním rozvaděči, to je naše volba.
- **Chránič 5 × IΔn:** tabulka vypínacích časů ve vyhledaném výkladu uvádí nejvýš 0,04 s. Použití pro podmínku odpojení je třeba ověřit v textu ČSN 33 2000-4-41.
- **Porovnání s referencí:** odpor smyčky souhlasí do 1 % s šesti hodnotami [tabulky F26](https://www.electrical-installation.org/enwiki/TN_system_-_Earth-fault_current_calculation) pro jističe B.
- **Selektivita a SPD:** žádné výchozí hodnoty, jen údaje zadané z podkladů výrobce.

## Jak číst matici

- **Nález** upozorňuje na výsledek stávající dílčí kontroly, nikoli na konečný posudek.
- **Soulad neověřen** znamená, že z dostupných nálezů nelze prokázat provedení kontroly v celém potřebném rozsahu.
- **Jen pro návrh** znamená, že parametr lze použít při návrhu; matice nepotvrzuje jeho použití ve stávající instalaci.
- U každého pravidla je vidět zdroj z profilu, zda je uveden článek a zda byly zadány vlastní hodnoty projektu. Uvedený zdroj v profilu není nezávislé ověření článku.

Před přidáním kladného výsledku kontroly je potřeba doložit konkrétní článek a edici z úplného znění, ověřit použitelnost a výjimky pro daný objekt, zaznamenat původ parametrů a testovat samotné kladné vyhodnocení, nejen absenci nálezu.

## Prostup tepla ze skladby

Text ČSN EN ISO 6946 jsme neměli. Postup a hodnoty jsou z veřejných druhotných zdrojů, dohledané 31. 12. 2026.

- **Odpory při přestupu tepla** Rsi 0,13 (vodorovný tok, stěna), 0,10 (nahoru, strop), 0,17 (dolů, podlaha) a Rse 0,04 m²K/W: [CIBSE, Conventions for U-value calculations](https://www.cibse.org/media/wzrjrf3l/conventions-for-u-value-calculations.pdf). Shodné vodorovné plochy a Rse v zimě uvádí [TZB-info](https://www.tzb-info.cz/docu/tabulky/0000/000068_help.html), u svislých neprůsvitných konstrukcí ale uvádí Rsi 0,25 podle ČSN 73 0540-2, které platí pro povrchové teploty, ne pro U.
- **Vrstvy s výztuhou:** průměr horní a dolní meze odporu, platnost do poměru mezí 1,5 (CIBSE). Kontrolní příklad v testu je z [Uni Kassel](https://www.uni-kassel.de/fb6/bpy/de/forschung/veroeffentlichungen/Publikationen00/Hoettges_UWert6946).
- **Rse 0 u zeminy** a stejný odpor na obou stranách vnitřní konstrukce je naše volba výpočtu. Tepelný odpor zeminy podle ČSN EN ISO 13370 se nepočítá.
- **Vodivosti materiálů** aplikace neobsahuje, zadává je uživatel se zdrojem.

## Dimenzování potrubí

Text ČSN 75 5455 ani ČSN EN 806-3 jsme neměli. Postup je z veřejných druhotných zdrojů, dohledaných 31. 12. 2026.

- **Výpočtový průtok obytných budov** Qd = √Σ(QA² · n), tlaková ztráta s násobkem na místní odpory a rovnováha tlaků v přípojce, výšky, vodoměru, zařízení a potrubí: [ČVUT, Výpočet vodovodu](https://tzb.fsv.cvut.cz/files/vyuka/125tz01/cviceni/podklady/uloha_2/vodovod_vypocet_2023.pdf). Jiné vzorce pro ostatní budovy aplikace nemá.
- **Tření:** Darcy–Weisbach a Colebrook–White. Test porovnává čtyři rozměry plastových trubek s [tabulkou ČVUT](https://users.fs.cvut.cz/~vavrirom/ZTI/NEW/007_SV_2.pdf) při 0,5 l/s, odchylka do 12 %. V tabulce jsou řádky podle rychlostí zřejmě posunuté o jeden rozměr, porovnáváme proto podle vnitřního průměru, kterému odpovídá uvedená rychlost.
- **Přechodové proudění** (Re 2300–4000) bere vyšší z laminárního a turbulentního součinitele, to je naše volba.
- **Kolena, odbočky a změny průměru** (volitelně místo násobku): vzorce Rennelse a Hudsona (Pipe Flow, 2012) a Crane TP-410 podle [dokumentace knihovny fluids](https://fluids.readthedocs.io/fluids.fittings.html), dohledáno 2. 1. 2027. Samotné knihy jsme neměli. Testy ověřují výsledky příkladů 7-35 a 7-36 z Crane a příkladu kolena, jak je dokumentace uvádí. Záporný součinitel bereme jako nulu a změnu průměru jako náhlou, to je naše volba. Nejde o postup z ČSN.
- **Rychlosti, drsnosti, násobky, poloměry kolen, tlaky a řady trubek** aplikace neobsahuje, zadává je uživatel se zdrojem.

## Radiátory a roční potřeba tepla

Text ČSN EN 442, DIN 4703 ani ČSN EN ISO 52016-1 jsme neměli. Postup je z veřejných druhotných zdrojů, dohledaných 31. 12. 2026.

- **Přepočet výkonu radiátoru** Q = Qn · (Δt / Δtn)^n, logaritmický rozdíl při podílu teplot pod 0,7: [Bašta, ČVUT](https://portal.cvut.cz/wp-content/uploads/2017/04/PP2008-05-Basta.pdf). Podle [TZB-info](https://www.tzb-info.cz/tabulky-a-vypocty/42-prepocet-tepelnych-vykonu-otopnych-teles) pracuje ČSN EN 442 jen s aritmetickým rozdílem, logaritmický dává při velkém ochlazení nižší výkon.
- **Roční teplo na vytápění** denostupňovou metodou: [ČVUT, Potřeba tepla](https://tzb.fsv.cvut.cz/vyucujici/91/6_vytapeni_ohrev_tv/6a_pripravatv_potreba_tepla). Tamní součinitel ε (nesoučasnost, regulace, rozvod) zadává uživatel jako opravný součinitel. Teplou vodu počítáme celý rok stejně, letní snížení ne.
- **Výkony, exponenty, topné faktory a délku sezony** aplikace neobsahuje.
