# Dimenzování potrubí vody a vzduchu (krok 5, část 3a)

Aplikace zná průtok a rychlost v úseku, průměr ale volí uživatel a tlaková ztráta se nepočítá.

## Rozsah

- **Souběh odběru vody:** prostý součet (jako dosud), nebo `Qd = √Σ q²` pro obytné budovy podle ČSN 75 5455. Závlaha a vzduch se sčítají vždy.
- **Průměry:** ke každé trase nejmenší trubka ze zadané řady, ve které průtok nepřekročí zadanou rychlost. Návrh se použije až po výběru, jedním krokem.
- **Tlakové ztráty:** tření (Darcy–Weisbach, Colebrook) krát zadaný násobek na místní odpory. U vody cesta od přípojky k výtoku přes ohřívač nebo ventil, výška a zbývající přetlak. U vzduchu cesta od jednotky k vyústce, tlak ventilátoru a kolik má vyústka přiškrtit.
- Skupiny voda, závlaha a vzduch mají vlastní řadu trubek, rychlost, drsnost, násobek a tlaky. U skupiny je zdroj hodnot.

## Pravidla

- Řadu trubek, rychlost, drsnost, násobek ani tlaky aplikace nenabízí. Bez řady nebo rychlosti návrh průměru není, bez drsnosti a násobku není tlaková ztráta.
- Trasa má jeden průměr, rozhoduje její nejvyšší průtok.
- Předem vybrané jsou jen trasy bez průměru. Trasu se zamčeným úsekem návrh nemění.
- Venkovní a odpadní vzduch s jedinou mřížkou převezme průtok přívodu a odvodu jednotky.

## Data

`serviceSettings.waterDemand`, `serviceSettings.sizing[water|irrigation|air]`. Příkaz `project.setServices` mění jen poslané položky. Verze schématu 56.

## Mimo rozsah

Kanalizace (odtokové jednotky), cirkulace, tepelné ztráty potrubí a izolace, vodoměr a filtr zvlášť (patří do ztráty před výtokem), hluk, křivka ventilátoru, součinitele jednotlivých tvarovek. Topné potrubí, radiátory a tepelné čerpadlo jsou část 3b.
