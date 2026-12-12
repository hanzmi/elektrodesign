# M7c 3D pohled rozvaděče – plán a otázky

## 1. Zdroje

- SPEC Modul 5: „3D: parametrické modely skříně a přístrojů v three.js, volitelně GLB od výrobce;
  orbit, řez, otevřená dvířka“; US-05; stack „three.js přes @react-three/fiber + drei“.
- Akceptace M7: „3D pohled synchronní s 2D“.
- docs/plan/M7.md: I6, I7, bod 13, Q36 (jen 3D rozvaděče, ne budovy a tras), Q37 (three + fiber +
  drei, líně načítané, bez GLB), Q42 (M7c jako samostatný PR).

Mimo M7c: 3D budovy a tras (SPEC „později“), GLB modely výrobců, přesun přístrojů v 3D (Q45).

## 2. Akceptační kritéria

| ID  | Kritérium                                                                                                                                                                | Ověření                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| C1  | Záložka **3D** v pohledu Rozvaděč vedle Čelní pohled / Schéma / Obvody                                                                                                   | e2e                               |
| C2  | Skříň v měřítku: rozměry ze skříně (`dimensionsMm`), jinak odvozené z řad × TE                                                                                           | unit                              |
| C3  | DIN lišty a přístroje na pozicích ze `slot` (řada, modul), šířka = moduly × 17,5 mm, barva podle druhu jako v čelním pohledu, popisek na čele                            | unit + e2e                        |
| C4  | Orbit (otáčení, posun, zoom), tlačítko „Výchozí pohled“                                                                                                                  | e2e (ovládání se vykreslí)        |
| C5  | Dvířka zavřená / otevřená (přepínač)                                                                                                                                     | e2e                               |
| C6  | Řez: posuvník svislé řezné roviny zleva doprava (boční průřez skříní, lištami a přístroji)                                                                               | unit (rovina) + e2e               |
| C7  | Výběr sdílený s `panelSelection`: klik na přístroj v 3D vybere ho v čelním pohledu, schématu a tabulce a naopak; změna v 2D (přesun, nový přístroj) se hned projeví v 3D | e2e                               |
| C8  | 3D se načítá líně (samostatný chunk), start aplikace se nezvětší                                                                                                         | build (velikost vstupního chunku) |
| C9  | Přístupnost: seznam přístrojů vedle plátna (klávesnicí vybratelný), plátno má popisek                                                                                    | e2e                               |

## 3. Návrh

### packages/electrical (test-first)

1. `panel/scene3d.ts` – čistá funkce `panelScene(project, panelId, opts)` → popis scény v mm, bez
   three.js:
   - `enclosure`: vnější rozměry (š × v × h), tloušťka stěn, otvor dvířek a jejich závěs;
   - `rails`: DIN lišty (y, délka);
   - `devices`: kvádry `{ id, kind, label, x, y, z, w, h, d, selectedable }` z `slot`;
     nerozmístěné přístroje se nezobrazí (jsou v seznamu „Nerozmístěné“ v čelním pohledu);
   - souřadnice: počátek v levém dolním zadním rohu skříně, osa z k čelu.
   - Šířka skříně bez `dimensionsMm` = moduly na řadu × 17,5 mm + okraje; výška = řady × rozteč
     - okraje. Rozměry přístrojů a rozteč jsou **ilustrační konstanty** (Q44), ne hodnoty z normy;
       do kontrol nevstupují.
2. `sectionPlane(scene, t)` – poloha řezné roviny pro posuvník 0–1 (unit).

### apps/web

3. `PanelSub` + `'3d'`; záložka `panel-sub-3d`.
4. `editor/Panel3D.tsx` načtený přes `lazy()`: `<Canvas>` (fiber), `OrbitControls`, kvádry
   s obrysem (`Edges`), popisky `Text` s **lokálním** písmem Noto Sans (žádné stahování z CDN),
   dvířka jako otočná deska, řez přes `clippingPlanes` renderu.
5. Ovládací lišta: Dvířka, Řez (posuvník), Výchozí pohled. Seznam přístrojů vedle plátna
   (`panel3d-device`), sdílí výběr.
6. Pro e2e: kontejner nese `data-ready` po prvním snímku a `data-devices` (počet), každý přístroj
   ve scéně má v seznamu záznam s `data-label`; klik do plátna se ověří přes promítnutou polohu
   přístroje, kterou komponenta vystaví v atributu `data-hit` (jen id → střed v px, bez logiky).
7. i18n `panel3d.*`, nápověda.

### Závislosti (Q37 – schváleno)

- `three` 0.187 (MIT), `@react-three/fiber` 9.8 (MIT, podporuje React 19.0–19.3),
  `@react-three/drei` 10.7 (MIT), `@types/three` 0.187 (MIT, dev). Zápis do `docs/LICENSES.md`
  ve stejném commitu.

## 4. Postup (větev `feat/m7c`, malé commity)

1. Plán (tento soubor).
2. `scene3d` – testy, pak implementace.
3. Závislosti + LICENSES.
4. `Panel3D` + záložka + ovládání + seznam.
5. e2e `panel-3d.spec.ts`, nápověda, kontrola velikosti chunků.

## 5. Otázky

- **Q44 – Rozměry přístrojů a skříně v 3D.** Model zná jen šířku v TE (17,5 mm). Výšku a hloubku
  přístrojů ani rozteč lišt nemáme. Navrhuji **ilustrační konstanty** jen pro zobrazení
  (přístroj 90 × 70 mm, rozteč řad 150 mm, okraje skříně 50 mm), jasně označené v kódu
  a v nápovědě jako orientační; skutečné rozměry skříně se použijí, když jsou zadané
  (`dimensionsMm`). Souhlas, nebo chcete hodnoty zadávat (např. hloubka přístroje u druhu)?
- **Q45 – Úpravy v 3D.** Navrhuji 3D jen k prohlížení a výběru; přesun přístrojů zůstane
  v čelním pohledu (přetahování v 3D je nepřesné). Souhlas?
- **Q46 – Řez.** Navrhuji jednu svislou řeznou rovinu posouvanou zleva doprava (boční průřez:
  vidět hloubku přístrojů a lišty). Stačí, nebo chcete i vodorovný řez po řadách?

## 6. Rozhodnutí (2026-12-12)

- **Q44:** orientační konstanty jen pro zobrazení (přístroj 90 × 70 mm, rozteč řad 150 mm, okraj
  skříně 50 mm); zadané `dimensionsMm` skříně mají přednost.
- **Q45:** 3D jen k prohlížení a výběru; přesun zůstává v čelním pohledu.
- **Q46:** jedna svislá řezná rovina posouvaná zleva doprava.
