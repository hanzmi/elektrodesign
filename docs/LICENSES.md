# Licence knihoven, datasetů a modelů

Každá přidaná závislost, dataset nebo model sem patří ve stejném commitu, ve kterém přibyl.
Používáme jen licence, které dovolují komerční použití (SPEC: Rozhodnutí – předplatné později).

## Runtime (součást aplikace v prohlížeči)

| Knihovna                                          | Verze        | Licence                                                       | Balíček            | Použití                                                                                                 |
| ------------------------------------------------- | ------------ | ------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------- |
| immer                                             | 11.2         | MIT                                                           | core               | neměnný stav, patche pro zpět/vpřed                                                                     |
| zod                                               | 4.6          | MIT                                                           | io, rules, catalog | validace projektu, profilů pravidel a katalogu                                                          |
| fflate                                            | 0.8          | MIT                                                           | io                 | ZIP kontejner souboru .edc                                                                              |
| react, react-dom                                  | 19.3         | MIT                                                           | web                | UI                                                                                                      |
| zustand                                           | 5.1          | MIT                                                           | web                | obal nad historií jádra pro překreslení UI                                                              |
| i18next, react-i18next                            | 27.2 / 18.0  | MIT                                                           | web                | překlady UI (texty přes klíče)                                                                          |
| konva, react-konva                                | 10.13 / 19.3 | MIT                                                           | web                | 2D editor půdorysu (plátno, vrstvy, hit-testing)                                                        |
| dexie                                             | 4.4          | Apache-2.0                                                    | web                | IndexedDB – automatické ukládání a obnovení po pádu                                                     |
| pdfjs-dist                                        | 6.5          | Apache-2.0                                                    | import, web        | čtení PDF (cesty, styly, texty), vykreslení podkladu                                                    |
| @fluentui/react-components, @fluentui/react-icons | 9.75 / 2.0   | MIT                                                           | web                | vzhled M365 (Fluent 2): ribbon, ovládací prvky, ikony                                                   |
| html-to-image                                     | 1.11         | MIT                                                           | web                | snímek okna pro hlášení chyby (výběr oblasti)                                                           |
| pdf-lib, @pdf-lib/fontkit                         | 1.17 / 1.1   | MIT                                                           | io                 | zápis PDF (jednopólové schéma rozvaděče, M8a), vložení písma                                            |
| @expo-google-fonts/noto-sans (písmo Noto Sans)    | 0.4          | MIT (balíček), SIL OFL 1.1 (písmo)                            | io (testy), web    | písmo PDF výkresů s českou diakritikou (vložené podmnožiny 400 a 700)                                   |
| three                                             | 0.187        | MIT                                                           | web                | 3D pohled rozvaděče (M7c), export GLB přes GLTFExporter z examples (M8d), načítaný líně                 |
| @react-three/fiber, @react-three/drei             | 9.8 / 10.7   | MIT (drei: tranzitivně i Apache-2.0, ISC, BSD-3-Clause, Zlib) | web                | React nad three.js; z drei jen OrbitControls, Text, Edges (popisky písmem Noto Sans z balíčku, bez CDN) |

## Vývojové nástroje (nejsou v distribuci aplikace)

| Nástroj                                                   | Verze                       | Licence    | Použití                                                                |
| --------------------------------------------------------- | --------------------------- | ---------- | ---------------------------------------------------------------------- |
| typescript                                                | 6.0                         | Apache-2.0 | překladač a typová kontrola (TS 7 zatím nepodporuje typescript-eslint) |
| vite, @vitejs/plugin-react                                | 8.4 / 6.3                   | MIT        | build a dev server                                                     |
| vitest, @vitest/coverage-v8                               | 5.1                         | MIT        | unit testy a pokrytí                                                   |
| @playwright/test                                          | 1.65                        | Apache-2.0 | e2e testy v Chromiu                                                    |
| fake-indexeddb                                            | 6.2                         | Apache-2.0 | IndexedDB v paměti pro testy ukládání a záloh                          |
| eslint, @eslint/js, typescript-eslint, globals            | 10.16 / 10.0 / 8.75 / 17.15 | MIT        | lint, hranice balíčků                                                  |
| prettier                                                  | 3.10                        | MIT        | formátování                                                            |
| simple-git-hooks                                          | 2.14                        | MIT        | pre-commit hook (lint, typecheck, test)                                |
| @types/node, @types/react, @types/react-dom, @types/three | –                           | MIT        | typy                                                                   |

## Datasety a testovací data

| Zdroj                                                                                | Licence                                                                                                                                                                                                                                   | Ve verzování      | Použití                                                   |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | --------------------------------------------------------- |
| `fixtures/dum-01` (výkresy vlastního domu)                                           | soukromé                                                                                                                                                                                                                                  | ne (`.gitignore`) | golden testy jen lokálně                                  |
| `fixtures/dum-01-expected`                                                           | vlastní, anonymizované                                                                                                                                                                                                                    | ano               | očekávané výstupy                                         |
| `packages/catalog/data/cz.json` (výchozí katalog CZ)                                 | vlastní, typové položky bez objednacích kódů a cen                                                                                                                                                                                        | ano               | výchozí katalog prvků (M2)                                |
| `packages/catalog/data/din.json` (konkrétní přístroje na DIN lištu, #97)             | jednotlivé technické údaje a objednací čísla opsané 28. 12. 2026 z technických listů výrobců, odkaz je u každé položky; bez textů, obrázků a cen; názvy a značky patří výrobcům                                                           | ano               | výběr výrobku v rozvaděči, výkaz                          |
| `fixtures/catalog/*.csv`                                                             | vlastní, smyšlené položky                                                                                                                                                                                                                 | ano               | testy importu CSV (M2)                                    |
| `packages/rules/src/norms/cz-norms.json` (přehled norem pro nápovědu)                | vlastní (podklad dodal uživatel); označení, názvy oblastí a veřejné údaje (vydání, účinnost, shrnutí vlastními slovy) s odkazem na zdroj u každého záznamu; žádný text norem                                                              | ano               | nápověda „Normy pro elektro rozvody“ a „Soulad s normami“ |
| `packages/core/src/cable-sizing-defaults.ts` (výchozí dovolené proudy a součinitele) | jednotlivé číselné hodnoty opsané z veřejných přetisků IEC 60364-5-52 (Top Cable, Electrical Installation Guide), bez textu a vzhledu tabulek; přetisky neuvádějí licenci, TODO: před komerčním vydáním ověřit práva k hodnotám u ČAS/IEC | ano               | výchozí podklady dimenzování kabelů (#94)                 |
| `fixtures/rastr/*`                                                                   | TODO: ověřit původ a licenci každého obrázku                                                                                                                                                                                              | ano               | testy importu rastru (M6)                                 |

## Modely

Žádné (v1 bez AI).
