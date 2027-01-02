# Skladby konstrukcí na stavbě a převzetí z knihovny DEK

Projekt má vlastní seznam skladeb. Skladba se přiřadí stěnám, podlaze, stropu nebo střeše a je vidět v řezu, ve 3D, ve výkazu a v prostupu tepla.

## Použití

- **Skladby konstrukcí** v pásu nástrojů: vrstvy, řez, odkryté vrstvy, přiřazení.
- **Z knihovny DEK:** Claude s konektorem Stavební knihovna DEK a s připojeným projektem skladbu vyhledá a navrhne `construction.save` a `construction.assign` přes `preview_edit`. Uživatel změnu schválí v prohlížeči. Aktuální stav čte `construction_check`.

## Data (schéma 94)

- `constructions[]`: `id`, `name`, `kind`, `layers` od interiéru ven, `source` (název, adresa, den opsání). Druh materiálu `look` určuje jen barvu a šrafu.
- `Wall.buildUp`: přiřazená skladba celé stěny nebo vrstvy zevnitř a zvenku, a stav stěny před přiřazením. Odebrání skladby ho vrátí.
- `Floor.constructions`, `Room.constructions`: podlaha a strop. Místnost má přednost před podlažím.
- `Roof.constructionId`: skladba opsaná do vrstev střechy. `between` = vrstva mezi krokvemi, do tloušťky se nepřičítá.

## Pravidla

- Tloušťka stěny na výkresu se změní jen s výslovným povolením (`resize`), a to na obě strany od osy.
- Úprava skladby se propíše do stěn jen při stejné tloušťce a mimo zamčené. Ostatní hlásí `outdatedWalls`.
- Ruční změna vrstev stěny nebo střechy vazbu na skladbu zruší.
- Vrstva s tloušťkou 0 (nátěr, kotvy) se nekreslí a není ve výkazu.
- Vodivost se uloží k materiálům, jen když tam ještě není.

## Proč není DEK přímo v aplikaci

[Podmínky](https://deksoft.eu/podminky-pouziti) (čteno 2. 1. 2027) dovolují kopírovat obsah jen pro osobní nekomerční použití a zakazují ho umístit na jiný webový server. Aplikace proto data DEK neobsahuje ani nezprostředkuje. Hledání přímo v aplikaci by potřebovalo souhlas DEK.

## Mimo rozsah

Kondenzace, kotvy a krokve v součiniteli U skladby, IFC (skladby export ohlásí jako nepřenesené), osazení stěny na jednu stranu od osy.
