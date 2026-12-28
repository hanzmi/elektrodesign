# Společný model stavby, prostupy a kolize

## Výšky

- Podlaží má výšku čisté podlahy nad ±0. Prvky, trasy a otvory se měří od čisté podlahy.
- **Stěna stojí na hrubé desce a její výška se měří od ní**, stejně jako v kladečském plánu. Horní hrana nad čistou podlahou je tedy výška stěny minus skladba podlahy.
- Nová stěna dostane výšku ke stropu včetně skladby. Změna skladby stávající stěny nemění. Když stěna ke stropu nedosáhne, 3D to ohlásí a nabídne dorovnání.
- Mezera mezi skladbou stropu a podlahou vyššího podlaží je stropní deska.

3D, svislý řez i kontrola kolizí berou stejná tělesa: zdivo a vrstvy stěny, překlady, věnec, skladby a desky.

## Potrubí

Potrubí je trasa s profesí voda, kanalizace, vytápění, větrání nebo plyn a s vnějším průměrem včetně izolace. Kreslí se nástrojem Trasa, má výšky i stoupačky. Kabely ani automatický návrh jí nevedou.

Médium, zařízení, průtoky a spády popisuje [Vzduchotechnika, voda, kanalizace a závlaha](rozvody-tzb.md).

## Prostupy a kolize

| Místo          | Co se hlásí                                                               |
| -------------- | ------------------------------------------------------------------------- |
| Stěna, strop   | prostup: bez návrhu, navržený, schválený                                  |
| Překlad, věnec | kolize, dokud zásah nepokryje schválený prostup                           |
| Křížení        | vzdálenost os je menší než součet poloměrů; schválit nejde, trasu posuňte |

- Prostup platí pro své místo a rozměr. Po posunu stěny, vedení nebo změně rozměru čeká na nové schválení.
- Schválení zapisuje uživatel se jménem a datem. Aplikace ho jen eviduje, zásah do nosné konstrukce posuzuje statik.
- Navržený rozměr je vedení a 10 mm na každou stranu. Není to požadavek normy, upravte ho podle izolace, dilatace a požárního utěsnění.
- U kabelu známe jen osu. Křížení kabelů mezi sebou se nehlásí.
