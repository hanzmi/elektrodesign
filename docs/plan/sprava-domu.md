# Správa hotového domu

Krok 9 plánu vývoje, druhá část. Schéma 66.

- **Údržba** (`packages/core/src/house-care.ts`): práce s intervalem v měsících, místem, osobou a historií. Další termín je poslední provedení plus interval, před prvním provedením platí zadaný první termín. Práce bez intervalu je jednorázová.
- Lhůty ani intervaly aplikace nepřednastavuje. Podle zařízení v projektu jen nabídne název práce.
- Zmeškaná údržba a údržba v příštích 60 dnech je v Přehledu. Kalendář `.ics` má opakování, zmeškaný termín dá na dnešek.
- **Měřiče:** odečty, spotřeba mezi nimi, na den a po kalendářních letech. Období přes Nový rok se dělí podle dní. Výměna měřiče je počáteční stav nového u posledního odečtu starého.
- **Kniha domu PDF:** předaná díla se zárukou a kontaktem, údržba s historií a spotřeba.
- Údržba i měřiče jsou soukromé údaje, MCP je čte a mění jen se zvláštním souhlasem.

Mimo rozsah: upozornění mimo aplikaci (jen přes kalendář), přílohy k údržbě, náklady na údržbu a srovnání měřičů s výpočtem energie, automatické odečty.
