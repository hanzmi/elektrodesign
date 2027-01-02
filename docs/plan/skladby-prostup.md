# Skladby konstrukcí a prostup tepla (krok 5, část 2)

Součinitel U se dosud jen opisoval ručně. Nově se spočítá ze skladby a tepelné ztráty si ho vezmou samy.

## Rozsah

- **Materiály:** název, součinitel tepelné vodivosti λ a zdroj hodnoty, jednou pro celý projekt.
- **Skladba** ke každé konstrukci z tepelných ztrát (stěna podle druhu a tloušťky, podlaha, strop): vrstvy od interiéru ven, tloušťka, výztuha s podílem (krokve, sloupky), u vzduchové mezery přímo odpor R.
- Stěna, která má vrstvy nebo tvárnici už v modelu, je použije bez dalšího zadání.
- Za konstrukcí může být venkovní vzduch, zemina, nebo místnost. Podle toho se zvolí odpor při přestupu tepla.
- Ručně zadané U má přednost, skladba ho nepřepíše. Smazáním U se začne počítat ze skladby.

## Výpočet

- `U = 1 / (Rsi + Σ d/λ + Rse)`. Vrstvy s výztuhou metodou horní a dolní meze (průměr `R'` a `R''`) podle ČSN EN ISO 6946.
- Odpory při přestupu: Rsi stěna 0,13, strop 0,10, podlaha 0,17; Rse venku 0,04, za konstrukcí s místností znovu Rsi, u zeminy 0. Původ hodnot v `docs/OVERENI-NOREM.md`.
- Poměr mezí nad 1,5 se ohlásí, metoda tam neplatí. Pro kovové výztuhy (CW profily) metoda neplatí nikdy, okno to říká.

## Pravidla

- λ aplikace nenabízí. Bez λ kterékoli vrstvy je U prázdné a okno řekne, u kterého materiálu chybí.
- Skladba pro výpočet nemění stěny ve výkresu ani výkaz materiálu. Rozdíl součtu vrstev a tloušťky stěny se jen ukáže.
- Knihovna DEK se nepoužila: λ v ní u většiny vrstev chybí a licence není ověřená. Převzetí jednotlivých skladeb uživatelem řeší `skladby-dek.md`.

## Data

`heat.materials[název] = {lambda, source}`, `heat.assemblies[klíč] = {layers, outer?, otherC?}`. Verze schématu 55, starší projekty beze změny.

## Mimo rozsah

Kondenzace a teplota povrchu, teplota zeminy (ČSN EN ISO 13370), větrané mezery, kotvy a tepelné mosty (zůstává přirážka), požadavky ČSN 73 0540-2, výpočet U oken z rámu a skla.
