# Očekávané výstupy pro dům 01

Ručně připravené očekávané výstupy (golden) k soukromým výkresům ve `fixtures/dum-01/`.
Výkresy samotné jsou v `.gitignore`; tyto JSON soubory neobsahují jména, adresy ani razítka,
a proto jsou ve verzování.

| Soubor                                             | Výkres             | Použije milník |
| -------------------------------------------------- | ------------------ | -------------- |
| `floorplan.expected.json`                          | d.1_04_pudorys.pdf | M1             |
| `RG.panel.expected.json`, `RP.panel.expected.json` | d.2_ZSE_05/06      | M7             |
| `1NP.links.expected.json`                          | d.2_ZSE_02         | M7             |
| `issues.expected.json`                             | všechny            | M5, M7         |

- `verified: false` znamená, že hodnoty zatím neověřil člověk proti výkresu.
- `match: exact` = výsledek musí obsahovat přesně tyto položky; `contains` = aspoň tyto.
- `source.sha256` hlídá, že se výkres nezměnil; golden testy při nesouladu selžou.
- Schémata: `../schemas/*.schema.json` (generovaná z `../schemas/expected.ts`).
- Golden testy, které potřebují PDF, se bez `fixtures/dum-01/` přeskočí (např. v CI).
