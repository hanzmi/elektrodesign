# UX-02a: společný vzhled a ovládací prvky

Výsledek #133. Proměnné jsou v [`ui/tokens.css`](../../apps/web/src/ui/tokens.css), prvky v [`ui/controls.tsx`](../../apps/web/src/ui/controls.tsx) a jejich vzhled v `ui/controls.css`. Hodnoty se shodují s motivem Fluent 2, který aplikace používá; shodu i kontrast hlídá `ui/tokens.test.ts`.

## Který prvek použít

| Potřeba                       | Prvek                                   | Pravidlo                                                 |
| ----------------------------- | --------------------------------------- | -------------------------------------------------------- |
| Hlavní krok                   | `<Action kind="primary">`               | V pohledu nejvýš jeden                                   |
| Běžná akce                    | `<Action>`                              | Výchozí volba                                            |
| Smazání nebo krok bez návratu | `<Action kind="danger">`                | Červený text a koš. Potvrzení jen tam, kde nestačí Zpět  |
| Odkaz v liště                 | `<Action kind="quiet">`                 | Bez rámečku, s ikonou                                    |
| Tlačítko jen s ikonou         | `<IconAction label="…">`                | Název je povinný, ukáže se po najetí                     |
| Akce teď nejde                | `reason="…"`                            | Vysvětlí proč. Tlačítko zůstane dosažitelné klávesou Tab |
| Akce běží                     | `busy`                                  | Druhé klepnutí nic nespustí                              |
| Záložky, které mění obsah     | `<Switcher kind="tabs">`                | Šipky, Home, End; vybraná má i silnou linku              |
| Volba jedné hodnoty           | `<Switcher>`                            | Stav čte čtečka přes `aria-pressed`                      |
| Zpráva                        | `<Notice kind="info/ok/warning/error">` | Vždy se symbolem. Chybu čtečka přečte hned               |
| Vysvětlivka                   | třída `ui-hint`                         | Pod prvkem, ne místo popisku                             |
| Tabulka                       | třída `ui-table`                        |                                                          |

## Paleta Stavonaut (#204)

| Role                      | Proměnná                                 | Barva                | Použití                                               |
| ------------------------- | ---------------------------------------- | -------------------- | ----------------------------------------------------- |
| Akcent                    | `--ui-accent`                            | `#00B8A6`            | Výplň hlavního tlačítka a aktivní volby               |
| Text na akcentu           | `--ui-on-accent`                         | `#082D3B`            | 5,80 : 1. Bílá má jen 2,50 : 1, na tyrkysovou nepatří |
| Odkaz, obrys, fokus       | `--ui-accent-strong`, `--ui-focus`       | `#00786D`            | 5,37 : 1 na bílé. Linka vybrané záložky, zaškrtávátko |
| Vybraný řádek, najetí     | `--ui-accent-soft`                       | `#E3F7F5`            | Vždy s linkou, tučným textem nebo značkou             |
| Text                      | `--ui-ink`, `--ui-muted`                 | `#082D3B`, `#4D636F` |                                                       |
| Pracovní plocha a panely  | `--ui-surface`, `--ui-surface-soft`      | `#FFFFFF`, `#F4F7F9` |                                                       |
| Chyba, upozornění, hotovo | `--ui-danger`, `--ui-warning`, `--ui-ok` | beze změny           | Vždy se symbolem a textem                             |

Motiv Fluent se stejnými hodnotami je v [`ui/theme.ts`](../../apps/web/src/ui/theme.ts).

| Stav         | Jak vypadá                                                         |
| ------------ | ------------------------------------------------------------------ |
| Běžný        | Bílé tlačítko s obrysem, hlavní krok má tyrkysovou výplň           |
| Aktivní      | Oblast má výplň, záložka silnou linku, volba obrys a světlou výplň |
| Při najetí   | `--ui-accent-hover`, u běžného tlačítka světle šedá                |
| Po stisknutí | `--ui-accent-down`                                                 |
| Fokus        | Obrys 2 px s odstupem 2 px. Leží na podkladu, ne na tyrkysové      |
| Zakázaný     | Šedá výplň, kurzor zákazu a vysvětlení proč                        |
| Čekající     | Točící se kolečko, druhé klepnutí nic nespustí                     |

Výběr v kresbě (půdorys, rozvaděč, osvětlení) zůstává modrý. Tyrkysová by v ní splynula s instalačními zónami a trasami. Beze změny jsou i barvy vodičů, fází, sítí, médií, stupnice osvětlení, kladečského plánu a fialový náhled návrhu.

| Před                                        | Po                                      |
| ------------------------------------------- | --------------------------------------- |
| ![Výkres před](UX-B2/vykres-pred.png)       | ![Výkres po](UX-B2/vykres-po.png)       |
| ![Rozvaděč před](UX-B2/rozvadec-pred.png)   | ![Rozvaděč po](UX-B2/rozvadec-po.png)   |
| ![Osvětlení před](UX-B2/osvetleni-pred.png) | ![Osvětlení po](UX-B2/osvetleni-po.png) |

Kontroly a vlastnosti přístroje v nových barvách: [kontroly](UX-B2/kontroly-po.png), [obvody](UX-B2/obvody-po.png).

Shodu CSS a Fluent a kontrast proměnných hlídá `ui/tokens.test.ts`. Text ve všech pracovních pohledech a oknech měří `e2e/theme.spec.ts`.

## Barvy

Proměnné `--ui-*` říkají stav ovládání: akce, výběr, chyba, upozornění, hotovo. Barvy vodičů, profesí, médií a uložení kabelů jsou v kódu vrstev výkresu (`panel-colors.ts`, `RouteLayer.tsx`, `UnitLayer.tsx`). Navzájem se nemíchají: červená trubka není chyba a červené tlačítko není topení.

## Pravidla pro nové moduly

1. Tlačítka, záložky a zprávy brát z `ui/controls.tsx`, nepsat vlastní styl pro `button`.
2. Barvy, mezery, zaoblení a vrstvy brát z proměnných. Nová hodnota patří nejdřív do `tokens.css`.
3. Stav nesmí být poznat jen podle barvy.
4. Texty přes i18n klíče.

## Co je převedené

- všechna mazací tlačítka (30 míst ve 25 souborech)
- záložky deníku, rozvaděče, nápovědy a rozpočtu, přepínače kabelů a cíle připojení
- Moje stavby a přepnutí režimu v horní liště, zprávy v pravém panelu a v kartě stavby
- tabulky sítě, VLAN a tepelných ztrát
- odstíny ovládání: desítky modrých v jednotlivých modulech nahradily proměnné (#133, #204)
- jednotný obrys při ovládání klávesnicí pro všechna nativní tlačítka

## Odstranění původních stylů

Původní pravidla pro `button` v jednotlivých modulech zatím zůstávají a společné prvky je přebijí. Odstraní se po převodu svého modulu:

| Styl                                        | Odstranit v |
| ------------------------------------------- | ----------- |
| `.modal`, `.buildings`, dialogy `.services` | #135        |
| `.ribbon*`, `.titlebar*`                    | #136        |
| `.segmented`, `.linklike` v panelech        | #139        |
| `.masonry`, `.elevation`, `.wall-detail`    | #144        |
| `.lux`                                      | #145        |
| `.budget`, `.invoices`, `.site-diary`       | #150        |

Zdvojená třída v `controls.css` se zjednoduší, až zmizí poslední z nich.

## Stejná akce ve dvou modulech

| Karta stavby          | Fotovoltaika        |
| --------------------- | ------------------- |
| ![](UX-02a/denik.png) | ![](UX-02a/fve.png) |

Ovládání nad výkresem s referenčním domem:

![](UX-02a/vykres.png)

Shodu vzhledu, ovládání záložek klávesnicí, viditelný obrys a neuříznuté popisky ověřuje `ui-controls.spec.ts`.
