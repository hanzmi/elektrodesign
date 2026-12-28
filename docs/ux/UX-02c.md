# UX-02c · Jednotná okna a ukládání

Úkol #135. Kód: `apps/web/src/ui/window.tsx` a `window.css`.

## Tři druhy oken

| Druh    | Co dělá                              | Záhlaví                                    | Okna                                                                                    |
| ------- | ------------------------------------ | ------------------------------------------ | --------------------------------------------------------------------------------------- |
| `live`  | každou změnu hned zapíše do projektu | „Změny se ukládají průběžně“, Zpět, Zavřít | osvětlení, 3D, materiál a rozpočet, deník, energie, teplo, rozvody TZB, IFC, řez a kóty |
| `draft` | sbírá návrh a zapíše ho až uložením  | stav, uložení, Zavřít nebo Zrušit          | kladečský plán, importy, průvodce stavbou, výběr z dokladu, formulář v deníku           |
| `view`  | nic nemění, ukazuje nebo stahuje     | Zavřít                                     | moje stavby, výkres podlaží                                                             |

Uložení znamená zápis do projektu v tomto prohlížeči; říká to nápověda stavu i tlačítka. Soubor `.edc` se
stahuje jen v Domů.

## Pravidla

- Záhlaví a spodní lišta stojí, posouvá se jen obsah. Vedlejší akce vkládá obsah přes `WindowHead`.
- Zavření neuloženého návrhu se v záhlaví zeptá: Uložit a zavřít, Pokračovat v úpravách, Zahodit změny.
  Obsah je po dobu dotazu neaktivní. Escape dotaz zruší. Platí i pro vynucené zavření prohlížečem.
- Nejde-li uložit, tlačítko uvádí důvod. Když zápis selže, okno zůstane otevřené i s hodnotami a ukáže chybu.
- Uložení běží jen jednou; druhé klepnutí dvojkliku nespustí nic pod zavřeným oknem.
- Zpět v okně vrací jen změny provedené v něm. Uložený návrh se vrací jedním krokem.
- Fokus se po zavření vrátí na tlačítko, které okno otevřelo. Vnořené okno nezavře rodiče.

Mimo společné okno zůstávají okna KNX, hlášení chyby (Fluent `Dialog` se stejným chováním fokusu), malé
okno kóty v řezu a okno MCP, které musí držet živé připojení i zavřené.

## Ověření

`e2e/windows.spec.ts`: okno vysoké 520 px, obě části kladečského plánu posunuté na konec, uložení bez rolování,
dvojklik, znovuotevření a jeden krok Zpět; dotaz a opakovaný Escape; nevyplněný název; okno v okně a návrat fokusu.

![Nízké okno](UX-02c/nizke-okno.png)

![Dotaz na neuložené změny](UX-02c/dotaz.png)

![Průběžné ukládání](UX-02c/prubezne.png)
