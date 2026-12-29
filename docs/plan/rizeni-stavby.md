# Řízení stavby

Nahrazuje dosavadní okno Stavební deník. Deník je jednou z částí, dosavadní data zůstávají a nic se nepřevádí ručně.

## Co modul obsáhne

| Část     | Obsah                                                                              | Stav       |
| -------- | ---------------------------------------------------------------------------------- | ---------- |
| Přehled  | aktuální etapa, výdaje, nabídky k rozhodnutí, co se blíží                          | 1. dodávka |
| Nabídky  | poptávky, oslovení dodavatelé, došlé nabídky, stav, porovnání, výběr               | 1. dodávka |
| Etapy    | dosavadní etapy a úkoly, nově časová osa, návaznosti a milníky                     | 2. dodávka |
| Smlouvy  | z přijaté nabídky smlouva, platební kalendář, vícepráce, pozastávka                | 3. dodávka |
| Náklady  | plán × zasmluvněno × fakturováno × zaplaceno po etapách, výhled plateb po měsících | 3. dodávka |
| Kontakty | adresář firem a osob společný pro nabídky, smlouvy a deník                         | 4. dodávka |
| Vady     | vady a nedodělky mimo kontroly před zakrytím, předání, záruky a reklamace          | 4. dodávka |
| Deník    | zápisy, fotografie, kontroly před zakrytím, štítky, PDF                            | hotovo     |

Řízení se zatím otevírá jako okno, stejně jako Rozpočet. Ve 2. dodávce se změní na běžnou stránku vedle ostatních oblastí, aby kvůli přechodu jinam nebylo nutné ho zavírat.

Každá dodávka je samostatný PR a po ní je modul použitelný. Pořadí lze změnit.

## 1. dodávka: okno a nabídky

- **Poptávka** je to, co se soutěží (střecha, okna, elektro). Má rozsah, etapu, termín pro nabídky a libovolný počet dodavatelů.
- **Nabídka** patří k poptávce. Stavy: poptáno, došla, jedná se, přijatá, nevybraná, dodavatel odmítl. Drží cenu, DPH, platnost, termín a záruku, co v ceně není, kontakt a přílohu PDF.
- **Historie.** Každá změna stavu nebo ceny se zapíše s datem, takže je vidět, jak se cena při jednání vyvíjela.
- **Přijetí** je samostatný krok. U poptávky je přijatá nejvýš jedna nabídka, zbylé se označí jako nevybrané a přijatá se zamkne proti úpravě. Zrušení přijetí vrátí stavy zpět.
- **Porovnání** jen ve stejném základu: svépomoc s DPH, firma bez DPH. Chybí-li sazba, nabídka se neporovná a aplikace to řekne. Sazba se nedoplňuje.
- **Připomenutí** v Přehledu: termín pro nabídky a konec platnosti nabídky u nerozhodnutých poptávek.
- Nabídky jsou soukromé údaje. MCP je čte a mění jen se zvláštním souhlasem jako deník a faktury.

Nabídky v Rozpočtu (`offers`) zůstávají. Oceňují jednotlivé řádky výkazu materiálu a fungují jen v režimu firmy; poptávka eviduje nabídku jako celek, i na práce, které ve výkresu nejsou.

Model je v `packages/core/src/tenders.ts`, verze schématu 49.

## Otázky k dalším dodávkám

1. Jsou ve smlouvách potřeba zálohy a pozastávka, nebo stačí platební kalendář?
2. Má harmonogram hlídat návaznosti (posun jedné etapy posune další), nebo stačí ruční termíny na časové ose?
3. Bude modul používat jeden člověk, nebo více lidí na více zařízeních? Projekt je dnes jen v prohlížeči a sdílení je samostatný větší úkol.
