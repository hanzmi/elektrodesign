# ElektroDesign – pravidla pro práci

- Specifikace: docs/SPEC.md. Před každým milníkem ji přečti a napiš plán + otázky.
- Pracuj po milnících M0–M8, každý milník ve vlastní větvi a PR.
- Doménová logika jen v packages/core, geometry, electrical, rules. UI ji jen volá.
- Změny modelu výhradně přes příkazy (command + patch), kvůli undo/redo.
- Automatika nikdy nepřepíše entity s origin=manual nebo locked=true. Na to existuje test.
- Hodnoty z norem nevymýšlej. Chybí-li, nech v profilu null + TODO a zeptej se.
- Pravidla a routing piš test-first; fixtures v /fixtures.
- Nepřidávej dataset, model ani knihovnu bez zápisu licence do docs/LICENSES.md.
- Malé commity, Conventional Commits, pnpm test musí projít před commitem.
- UI texty česky přes i18n klíče, ne natvrdo.

## Podklady v tomto balíčku

- docs/SPEC.md – úplná specifikace (zdroj pravdy)
- docs/FINDINGS.md – co jsme ověřili na reálných výkresech a jak
- fixtures/dum-01 – výkresy vlastního domu (soukromé, NIKDY necommitovat do veřejného repa)
- fixtures/rastr – rastrové plány pro testy importu obrázků
- prototypes/ – průzkumné Python skripty; jen reference, produkční kód píšeme v TS dle SPEC
