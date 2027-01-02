# Přejímka digitálního dvojčete (#362)

Dva smyšlené domy, starší EDC a cizí DXF prošly stejnou cestou: návrh, výkresy, 3D, výkaz, soubory a
opakování bez obrazovky přes MCP. Popis domů je ve `fixtures/twin/README.md`.

## Jak ji zopakovat

```sh
# čísla, výkaz, starší soubory, MCP; soubory uloží do složky
ACCEPT_OUT=/tmp/prejimka npx vitest run apps/web/src/acceptance.test.ts
# prohlížeč; bez ACCEPT_OUT jen cesta na počítači a na telefonu, s ním i obrázek, video a časy
(cd apps/web && npx vite build && ACCEPT_OUT=/tmp/prejimka npx playwright test acceptance --trace off)
```

## Výsledky

| Přejímka                                            | Výsledek                                                                                                 | Kde                  |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------- |
| okno o 300 mm                                       | 300 mm v půdorysu A101, na fasádě A301, ve scéně 3D a v GLB; řez oknem A201 drží výšku                   | `acceptance.test.ts` |
| okno v souborech                                    | 0,3 m v IFC (IfcOpenShell) i v GLB (Blender), ostatní okna stojí, označení prvků stejná                  | ručně, 2. 1. 2027    |
| Zpět                                                | projekt, otisk scény i bajty IFC jako před změnou                                                        | `acceptance.test.ts` |
| povrch líce                                         | změní se jeden materiál a jeho práce, nic jiného                                                         | `acceptance.test.ts` |
| den, noc, přehrání prezentace                       | projekt i výkaz beze změny                                                                               | `acceptance.test.ts` |
| dům A přes MCP po schválených krocích               | stejné prvky, rozměry, výkaz s cenami a listy; v modelu domu stejný počet prvků IFC i seznam chybějícího | `acceptance.test.ts` |
| připojení jen pro elektro                           | nezmění okno, povrch, řez, pozemek, prezentaci ani postup stavby                                         | `acceptance.test.ts` |
| EDC schématu 66, DXF v metrech i milimetrech        | výkresy, IFC, GLB a prezentace vzniknou, projekt se nezmění                                              | `acceptance.test.ts` |
| fasáda, den a noc na počítači a emulovaném telefonu | bez nápovědy, den a noc nejsou v historii                                                                | `acceptance.spec.ts` |

Mimo aplikaci ověřeno 2. 1. 2027:

| Soubor         | Program                        | Výsledek                                                         |
| -------------- | ------------------------------ | ---------------------------------------------------------------- |
| IFC domů A i B | IfcOpenShell, pravidla EXPRESS | 0 chyb, všechny tvary vzniknou                                   |
| GLB domů A i B | Blender 5.3                    | načte se, dům A má kameru i světla                               |
| PDF            | PyMuPDF                        | dům A šest listů, dům B pět, 420 × 297 mm                        |
| DXF            | ezdxf, kontrola                | AC1015, 0 chyb a 0 oprav, rozvržení pro každý list               |
| obrázek        | Pillow                         | 960 × 540, údaje a revize v PNG                                  |
| video          | ffmpeg                         | H.264, 1920 × 1080, 1 080 snímků, 36,000 s, dekóduje se bez chyb |

Rozdíl mezi aplikací a MCP: nové prvky dostanou pokaždé jiné ID, pokud ho příkaz neurčí. MCP navíc před
návrhem odmítne nedovolené připojení, samotný příkaz ne. Obnova je v obou případech Zpět po krocích.

## Měření

Kontejner se 4 jádry bez grafické karty, Chromium, WebGL 2 přes SwiftShader (kreslí procesor). Na zařízení
s grafikou budou časy jiné; reálné zařízení změřené není.

| Krok, dům A                            | Počítač           | Telefon (emulace Pixel 7) |
| -------------------------------------- | ----------------- | ------------------------- |
| první obraz Vizualizace                | 3,0 s             | 2,2 s                     |
| výběr fasády                           | 0,9 s             | 0,5 s                     |
| změna výrobku fasády                   | 0,5 s             | 0,5 s                     |
| přepnutí na noc                        | 1,7 s             | 1,2 s                     |
| paměť skriptů stránky po úklidu        | 37 MB             | 37 MB                     |
| kvalitní obrázek 960 × 540, 32 paprsků | 23 s              | neměřeno                  |
| video 36 s, Full HD, 1 080 snímků      | 5 min 10 s, 16 MB | neměřeno                  |

Paměť skriptů stránky při videu byla nejvýš 41 MB. Paměť vlákna, které video skládá, a paměť grafiky v tom není.

## Nálezy přejímky

| Nález                                                              | Jak ho vyvolat                                | Stav                                         |
| ------------------------------------------------------------------ | --------------------------------------------- | -------------------------------------------- |
| střecha bez sklonu v IFC, GLB a obrázku chyběla beze slova         | otevřít `acceptance-b.edc`, Předat model domu | opraveno, hlásí se i schodiště, pasy a deska |
| pozemek se v seznamu chybějícího v IFC počítal jako 6 zařízení TZB | totéž, formát IFC                             | opraveno, má vlastní řádek                   |
| na telefonu byl dům pod volbami a výběr plochy nebyl vidět         | Vizualizace na displeji 412 px                | opraveno                                     |

## Omezení

- Nevyzkoušené: fyzický telefon, zařízení s grafickou kartou, WebGPU, Safari a Firefox, skutečný projekt,
  AutoCAD a placené programy BIM.
- Střecha bez sklonu a pas bez rozměrů nemají tvar. Aplikace je nahlásí, rozměr nedoplní.
- IFC nemá textury, vlastní 3D modely ani pozemek. Otevření jiným programem nenahrazuje kontrolu projektantem.
- Obraz, stíny a jas jsou orientační.
- Soubory nové verze starší verze aplikace neotevře.

## Co zbývá na člověku

Na svém telefonu otevřít `acceptance-a.edc` a bez nápovědy najít okno, změnit fasádu a přepnout den a noc.
Zapsat telefon, prohlížeč a místo, kde se člověk zastavil.
