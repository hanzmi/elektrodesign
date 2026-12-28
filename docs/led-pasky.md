# LED pásky: napájení a nákup

## Délka, úbytek a jas

- Pásky zapojené za sebou tvoří jednu dráhu. Proud dalších úseků teče předchozími.
- **Délka** je vzdálenost od nejbližšího napájení. Při napájení z obou konců je to polovina pásku. Porovnává se s nejvyšší délkou výrobce pro napájení z jednoho konce.
- **Úbytek** počítá odpor dráhy tam a zpět. Úbytek na přívodním kabelu ukazuje samostatná část panelu.
- **Jas** vychází z úbytku diod: proud klesá úměrně napětí nad ním. Platí pro pásky s předřadným odporem. Pásky se stálým proudem drží jas, dokud mají dost napětí, a tento odhad pro ně neplatí.
- U barevných pásků se počítá plný proud všech barev, tedy horní mez úbytku.

Nejvyšší délku, odpor, úbytek diod, roli a rozteč střihu zadává uživatel podle výrobce. Chybějící údaj aplikace neodhaduje a uvede ho.

## Nákup

- Délka každého kusu se zkrátí na rozteč střihu a přidá se rezerva. Aplikace ukáže, kolik milimetrů zůstane bez pásku.
- Dělení hledá nejmenší počet rolí a tyčí a nejdřív využije zadané zbytky. U velkého počtu kusů prohledávání omezí a výsledek označí za odhad.
- Kusy delší než role nebo tyč se skládají a počítají se spoje.

## Výkaz

Zadaná délka tyče přidá do výkazu profil, volitelně difuzor, koncovky a spojky. Úseky stejného světla (společná skupina, výstup nebo propojení), jejichž konce leží do 20 mm od sebe ve stejné výšce, mezi sebou koncovku nemají a dostanou spojku. Konektory pásku se počítají jen po zapnutí, jinak se předpokládá pájení.
