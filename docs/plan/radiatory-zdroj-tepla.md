# Radiátory a zdroj tepla (krok 5, část 3b)

Aplikace počítá ztráty a podlahové topení. Radiátory, tepelné čerpadlo ani roční spotřebu neumí.

## Rozsah

- **Radiátor** je nové zařízení TZB. Typy s výkonem, jmenovitými teplotami a exponentem zadá uživatel z katalogu výrobce.
- Výkon se přepočte na skutečné teploty vody a místnosti. U místnosti je vidět ztráta, výkon podlahy, radiátorů a rezerva, u radiátoru průtok.
- **Návrh:** radiátorům bez typu vybere nejmenší typ, který zbývající ztrátu místnosti pokryje. Použije se jedním krokem, zadané a zamčené nemění.
- Kde je podlaha i radiátor, podlaha jede nejvýš na svůj výkon a zbytek nese radiátor.
- **Zdroj tepla:** výkon podle venkovní teploty (u kotle jedna hodnota), bod bivalence, chybějící výkon a záložní zdroj.
- **Roční potřeba** denostupňovou metodou, teplá voda a spotřeba zdroje, doba ohřevu zásobníku a výdrž akumulační nádrže.

## Pravidla

- Žádná předvyplněná data výrobce, exponent, délka topné sezony ani topný faktor. Chybějící vstup okno jmenuje.
- Výkon mimo zadané body tepelného čerpadla se neodhaduje.

## Data

`heat.radiators`, `heat.source`, `units[].radiator`, druhy zařízení `radiator` a `heatSource`. Verze schématu 57.

## Mimo rozsah

Potrubí k radiátorům (topení nemá rozlišený přívod a zpátečku), oběhové čerpadlo, expanzní nádoba, odmrazování, hluk venkovní jednotky, cena energie, solární a vnitřní zisky.
