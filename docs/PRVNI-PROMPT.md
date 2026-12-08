# První zadání pro Claude Code

Zkopírujte do Claude Code po otevření složky projektu (doporučeno v plan mode):

---

Přečti CLAUDE.md, docs/SPEC.md a docs/FINDINGS.md. Projdi i fixtures/ a prototypes/
(prototypy jsou jen reference v Pythonu, produkční kód bude v TypeScriptu podle SPEC).

Nic zatím neprogramuj. Připrav:
1. shrnutí, jak rozumíš cíli a architektuře (max. 15 řádků),
2. podrobný plán milníku M0 (struktura monorepa, balíčky, nástroje, CI, první testy),
3. návrh JSON formátů pro očekávané výstupy fixtures/dum-01 (místnosti, otvory,
   rozvaděče RP a RG, nálezy kontrol),
4. seznam nejasností a rozporů ve specifikaci, na které se mám odpovědět.

Po mém schválení implementuj M0 ve větvi feat/m0, s testy, a na konci napiš, co je
hotové a co ne podle akceptačních kritérií.
