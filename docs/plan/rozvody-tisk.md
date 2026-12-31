# Rozvody TZB ve výkresu podlaží (krok 5, část 1)

Výkres podlaží (PDF, SVG, DXF) dosud kreslil jen elektro. Potrubí, zařízení TZB a uzemnění v něm chyběly.

## Rozsah

- Volba **Obsah** výkresu: elektroinstalace (beze změny), slaboproud, voda a kanalizace, topení, větrání, uzemnění a hromosvod, koordinační výkres (vše).
- Potrubí barvou a druhem čáry podle média, popis zkratkou, vnějším průměrem, u kanalizace spádem se šipkou po spádu, u větrání průtokem.
- Stoupačka značkou s médiem, průměrem a podlažím, kam vede.
- Zařízení značkou se zkratkou jako v editoru (zdroj čtverec, koncový prvek kruh), název a u vyústek průtok.
- Topení: u místnosti s podlahovým vytápěním rozteč a počet okruhů.
- Legenda jen s tím, co na listu je. DXF má vlastní vrstvu pro každou profesi.
- „Všechna podlaží“ vynechá podlaží, kde zvolená profese TZB nic nemá.
- Dokumentace pro elektrikáře obsahuje i výkresy uzemnění.

## Pravidla

- Výkres jen ukazuje data modelu. Chybí-li průměr nebo průtok, v popisku není, nic se nedoplňuje.
- Průměr je vnější včetně izolace, tak jak ho model vede. Popis `Ø`, ne `DN`.
- Popisky se kladou tak, aby se nepřekrývaly; když u krátkého úseku není místo, popisek se vynechá.
- Barvy a čárkování mají jeden zdroj (`packages/io/src/vector-style.ts`) pro editor, náhled, SVG i PDF.

## Co část neřeší

- Potrubí je osa, ne obrys ve skutečné šířce. Výšky potrubí na výkresu nejsou.
- Smyčky podlahového vytápění model nemá, proto se nekreslí.
- Značky jsou zkratky s legendou, neodkazují na žádnou normu.
