# Dimenzování potrubí vody a vzduchu (krok 5, část 3a)

Aplikace zná průtok a rychlost v úseku, průměr ale volí uživatel a tlaková ztráta se nepočítá.

## Rozsah

- **Souběh odběru vody:** prostý součet (jako dosud), nebo `Qd = √Σ q²` pro obytné budovy podle ČSN 75 5455. Závlaha a vzduch se sčítají vždy.
- **Průměry:** ke každé trase nejmenší trubka ze zadané řady, ve které průtok nepřekročí zadanou rychlost. Návrh se použije až po výběru, jedním krokem.
- **Tlakové ztráty:** tření (Darcy–Weisbach, Colebrook) a místní odpory: zadaný násobek, nebo výpočet z tvarovek (níže). U vody cesta od přípojky k výtoku přes ohřívač nebo ventil, výška a zbývající přetlak. U vzduchu cesta od jednotky k vyústce, tlak ventilátoru a kolik má vyústka přiškrtit.
- Skupiny voda, závlaha a vzduch mají vlastní řadu trubek, rychlost, drsnost, násobek a tlaky. U skupiny je zdroj hodnot.

## Pravidla

- Řadu trubek, rychlost, drsnost, násobek ani tlaky aplikace nenabízí. Bez řady nebo rychlosti návrh průměru není, bez drsnosti a místních odporů není tlaková ztráta.
- Trasa má jeden průměr, rozhoduje její nejvyšší průtok.
- Předem vybrané jsou jen trasy bez průměru. Trasu se zamčeným úsekem návrh nemění.
- Venkovní a odpadní vzduch s jedinou mřížkou převezme průtok přívodu a odvodu jednotky.

## Místní odpory z tvarovek

U skupiny jde zvolit, zda místní odpory určí násobek (výchozí, dosavadní projekty se nemění), nebo kolena, odbočky a změny průměru na cestě.

- Ztráta jednoho odporu je `ζ · ρv²/2`. Úhly bere z výkresu, průtoky z výpočtu úseků, rozdělení v odbočce z poměru průtoků.
- **Koleno:** Rennels a Hudson. Potřebuje poloměr osy kolena ÷ vnitřní průměr, aplikace ho nenabízí; ostré koleno má 0,5. Tření po oblouku se nepřičítá, délka úseku vede až do rohu.
- **Odbočka a průchod kolem ní:** Crane TP-410, zvlášť rozdělení (přívod, voda) a spojení (odtah). Za odbočku se bere rameno stočené o víc než 45°, rozdvojka do stran má odbočky obě. Křížení se počítá jako odbočka T.
- **Změna průměru:** náhlé rozšíření a zúžení, tedy horní odhad proti skutečné redukci.
- Záporný součinitel (proud strhává druhý) se bere jako nula, zisk tlaku se do cesty nepočítá.
- Přípojka má průměr sousedního úseku. Koleno uvnitř přípojky se nepočítá, stejně jako ve výkazu tvarovek.
- Vzorce platí pro kruhové potrubí a tvarovky dost daleko od sebe. U vzduchotechniky a lisovaných tvarovek s přivřeným průřezem má přednost údaj výrobce, pak použijte násobek.

## Data

`serviceSettings.waterDemand`, `serviceSettings.sizing[water|irrigation|air]`. Příkaz `project.setServices` mění jen poslané položky. Verze schématu 56, `local` a `bendRatio` od verze 92.

## Mimo rozsah

Kanalizace (odtokové jednotky), cirkulace, tepelné ztráty potrubí a izolace, vodoměr a filtr zvlášť (patří do ztráty před výtokem), hluk, křivka ventilátoru, ventily a ostatní armatury. Topné potrubí, radiátory a tepelné čerpadlo jsou část 3b.
