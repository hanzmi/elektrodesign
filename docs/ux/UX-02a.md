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
- modré a červené odstíny ovládání: 16 různých nahradily tři proměnné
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
