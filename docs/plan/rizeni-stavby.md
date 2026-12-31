# Řízení stavby

Nahrazuje dosavadní okno Stavební deník. Deník je jednou z částí, dosavadní data zůstávají a nic se nepřevádí ručně.

## Co modul obsáhne

| Část        | Obsah                                                                              | Stav       |
| ----------- | ---------------------------------------------------------------------------------- | ---------- |
| Přehled     | aktuální etapa, výdaje, nabídky k rozhodnutí, co se blíží                          | 1. dodávka |
| Nabídky     | poptávky, oslovení dodavatelé, došlé nabídky, stav, porovnání, výběr               | 1. dodávka |
| Harmonogram | etapy a úkoly na časové ose, návaznosti a milníky                                  | hotovo     |
| Rozpočet    | soupis, ceny, plnění a faktury; výdaje a vlastní práce v části Výdaje              | hotovo     |
| Smlouvy     | z přijaté nabídky smlouva, platební kalendář, vícepráce, pozastávka                | hotovo     |
| Náklady     | plán × zasmluvněno × fakturováno × zaplaceno po etapách, výhled plateb po měsících | hotovo     |
| Kontakty    | adresář firem a osob společný pro nabídky, smlouvy a deník                         | hotovo     |
| Vady        | vady a nedodělky mimo kontroly před zakrytím, předání, záruky a reklamace          | hotovo     |
| Deník       | zápisy, fotografie, kontroly před zakrytím, štítky, PDF                            | hotovo     |

Řízení je běžná stránka vedle ostatních oblastí. Rozepsaný formulář na ní počká, i když uživatel odejde do výkresu. Oknem zůstávají jen záznamy ke stěně nebo místnosti, rozpočet místnosti nebo prvku otevřený z výkresu a zápis otevřený z tohoto okna.

Rozpočet je část Řízení, ne samostatná oblast. Vlastní volbu v Aktivních modulech nemá, zapíná a vypíná se s Řízením.

Po každé dodávce je modul použitelný. Pořadí lze změnit.

## 1. dodávka: nabídky

- **Poptávka** je to, co se soutěží (střecha, okna, elektro). Má rozsah, etapu, termín pro nabídky a libovolný počet dodavatelů.
- **Nabídka** patří k poptávce. Stavy: poptáno, došla, jedná se, přijatá, nevybraná, dodavatel odmítl. Drží cenu, DPH, platnost, termín a záruku, co v ceně není, kontakt a přílohu PDF.
- **Historie.** Každá změna stavu nebo ceny se zapíše s datem, takže je vidět, jak se cena při jednání vyvíjela.
- **Přijetí** je samostatný krok. U poptávky je přijatá nejvýš jedna nabídka, zbylé se označí jako nevybrané a přijatá se zamkne proti úpravě. Zrušení přijetí vrátí stavy zpět.
- **Porovnání** jen ve stejném základu: svépomoc s DPH, firma bez DPH. Chybí-li sazba, nabídka se neporovná a aplikace to řekne. Sazba se nedoplňuje.
- **Připomenutí** v Přehledu: termín pro nabídky a konec platnosti nabídky u nerozhodnutých poptávek.
- Nabídky jsou soukromé údaje. MCP je čte a mění jen se zvláštním souhlasem jako deník a faktury.

Nabídky v Rozpočtu (`offers`) zůstávají. Oceňují jednotlivé řádky výkazu materiálu a fungují jen v režimu firmy; poptávka eviduje nabídku jako celek, i na práce, které ve výkresu nejsou.

Model je v `packages/core/src/tenders.ts`, verze schématu 50.

## 2. dodávka: harmonogram a stránka

- **Návaznost:** etapa začne po konci předchozí, s volitelným odstupem ve dnech. Kruh ani odkaz na neexistující etapu nejde uložit. Obvyklé etapy žádné návaznosti předem nemají, zadává je uživatel.
- **Kolize** se jen ukáže. Termíny se samy nemění, posune je až tlačítko **Posunout navazující etapy a úkoly**, vypíše předem které a o kolik, a vrátí se jedním krokem zpět.
- **Posun** hýbe jen plánovanými etapami, vždy na později a se stejnou délkou. Nesplněné úkoly etapy se posunou s ní. Probíhající a hotové etapy zůstávají.
- **Úkoly mají podúkoly** v libovolné hloubce, po vzoru MS Planneru. U úkolu je kdo, začátek, termín, postup v procentech, priorita a milník.
- **Nadřazený úkol** má termíny, splnění a postup spočítané z podúkolů. Postup je průměr koncových podúkolů, bez vážení délkou.
- **Milník** je úkol s termínem označený jako milník.
- Návaznosti mezi úkoly a nástěnku popisuje [krok 6](kontakty-vady.md).
- Dny jsou kalendářní, víkendy a svátky se nepřeskakují.

Úkoly jsou v `packages/core/src/site-tasks.ts`, výpočet termínů v `packages/core/src/site-schedule.ts`, verze schématu 51.

## 3. dodávka: smlouvy a peníze

- **Smlouva** vznikne z přijaté nabídky, nebo samostatně. Drží cenu, základ DPH, podpis, termín, předání, etapu, záruku a přílohu PDF. K poptávce je nejvýš jedna.
- **Návrh:** smlouva bez data podpisu se do součtů nepočítá.
- **Platební kalendář:** záloha, dílčí platba, doplatek a pozastávka, splatné k datu nebo po etapě. Zálohy a pozastávka jsou druhy platby, kdo je nepotřebuje, nepoužije je.
- **Faktura** se přiřadí k platbě a zaplacení se bere z ní, aby se peníze nepočítaly dvakrát.
- **Vícepráce a méněpráce** čekají, jsou schválené, nebo zamítnuté. Cenu a termín mění jen schválené.
- **Peníze po etapách** a **výhled plateb** jsou v části Výdaje. Faktura patří k etapě smlouvy, jinak k jediné etapě, ve které ji uvádí deník.
- **Přehled** připomene splatnost plateb a termín dokončení.
- Smlouvy jsou soukromé údaje, MCP je čte a mění jen se zvláštním souhlasem.
- Zatím chybí tisk dodatku nebo předávacího protokolu a výpočet pozastávky procentem.

Model je v `packages/core/src/contracts.ts`, verze schématu 52.

## Otázky k dalším dodávkám

1. Bude modul používat jeden člověk, nebo více lidí na více zařízeních? Projekt je dnes jen v prohlížeči a sdílení je samostatný větší úkol.
