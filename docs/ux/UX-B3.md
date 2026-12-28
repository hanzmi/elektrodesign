# UX-B3: Stavonaut v aplikaci (#205)

Značku kreslí jediná komponenta [`ui/Logo.tsx`](../../apps/web/src/ui/Logo.tsx) z `brand/logo.svg` a `brand/symbol-maly.svg`. Vlastní kopie loga jinde nevznikají.

| Místo             | Co se zobrazí                                              |
| ----------------- | ---------------------------------------------------------- |
| Horní lišta       | Od 1151 px celé logo, pod touto šířkou jen symbol          |
| První kroky       | Celé logo nad volbou, jak začít                            |
| Moje stavby       | Celé logo v záhlaví seznamu                                |
| Načítání aplikace | Logo přímo v `index.html`, takže se ukáže dřív než skripty |
| Karta prohlížeče  | `favicon.svg` a titulek „název stavby · Stavonaut“         |
| Okno připojení AI | „Stavonaut MCP“                                            |

Čtečka přečte „Stavonaut“ jednou: název nese obal, kresba je pro ni skrytá. Název stavby se nemění, ani když obsahuje slovo ElektroDesign.

| Šířka                     | Snímek                                |
| ------------------------- | ------------------------------------- |
| Načítání                  | ![Načítání](UX-B3/start.png)          |
| Moje stavby               | ![Moje stavby](UX-B3/moje-stavby.png) |
| 1280 px                   | ![1280](UX-B3/lista-1280.png)         |
| 1024 px                   | ![1024](UX-B3/lista-1024.png)         |
| 640 px (1280 px při 200%) | ![640](UX-B3/lista-640.png)           |
| 390 px                    | ![390](UX-B3/lista-390.png)           |

Od 1024 px mají horní lišty nejvýš 120 px i s dlouhým názvem stavby. Na užších obrazovkách se řádky zalomí.

## Přechod ze staré verze

Logo i ikona jsou součástí sestavení a seznamu souborů pro práci bez signálu. Paměť souborů se dál jmenuje `elektrodesign-…`, aby nová verze uklidila po staré. Stejně zůstává jméno databáze a klíčů, jsou v nich uložené stavby.

Ověřeno v jednom profilu prohlížeče: stavba založená v předchozí verzi se po nasazení nové otevřela beze změny, nová značka byla vidět po prvním načtení, aplikace naběhla i bez sítě a úprava provedená bez sítě zůstala uložená.

Hlídá `e2e/brand.spec.ts`. Zbylé výskyty starého názvu v dokumentech a výstupech řeší #206.
