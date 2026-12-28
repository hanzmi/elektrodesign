# Stavonaut

Dříve ElektroDesign, přehled změn názvu je v [docs/ZMENY.md](docs/ZMENY.md).

Editor elektroinstalace rodinného domu v prohlížeči: půdorys, prvky, obvody, kabelové trasy, rozvaděče, KNX, slaboproud a výstupy. Projekt zůstává v prohlížeči a v souboru `.edc`.

Zdrojem pravdy je [docs/SPEC.md](docs/SPEC.md). Pravidla pro práci jsou v [CLAUDE.md](CLAUDE.md), pravidla pro MCP v [AGENTS.md](AGENTS.md).

## Spuštění

Potřebujete Node.js 22 nebo novější a pnpm 9.

```sh
pnpm install
pnpm --filter @ed/web dev
```

| Příkaz                                             | Co dělá                                                                     |
| -------------------------------------------------- | --------------------------------------------------------------------------- |
| `pnpm --filter @ed/web dev`                        | vývojový server                                                             |
| `pnpm build`                                       | sestavení aplikace a staženého serveru MCP do `apps/web/dist`               |
| `pnpm test`                                        | testy balíčků, editoru a MCP bez prohlížeče                                 |
| `pnpm lint`, `pnpm typecheck`, `pnpm format:check` | statické kontroly                                                           |
| `pnpm coverage`                                    | testy s pokrytím                                                            |
| `pnpm e2e`                                         | testy v prohlížeči (Playwright)                                             |
| `pnpm perf`, `pnpm perf:web`                       | měření výkonu                                                               |
| `pnpm mcp:docs`                                    | přegeneruje `docs/mcp-nastroje.md`                                          |
| `pnpm ux:docs`, `pnpm perf:ux`                     | inventura ovládání a měření kroků, viz `docs/ux/UX-01a.md`                  |
| `node prototypes/ux-01b/overeni.mjs`               | prototyp nabídek, viz `docs/ux/UX-01b.md`; vyžaduje Playwright z `apps/web` |

## Struktura

| Složka       | Obsah                                                                 |
| ------------ | --------------------------------------------------------------------- |
| `packages/*` | doménová logika bez uživatelského rozhraní                            |
| `apps/web`   | editor (React, Konva); náročné výpočty na pozadí jsou v `src/compute` |
| `worker`     | Cloudflare Worker pro online MCP                                      |
| `tools`      | server MCP, evidence pokrytí funkcí a měření                          |
| `fixtures`   | testovací data                                                        |

Výkresy ve `fixtures/dum-01` a `fixtures/rastr-local` jsou soukromé a do veřejného repozitáře nepatří. Testy, které je potřebují, se bez nich přeskočí.

## Testy na vlastním počítači

GitHub Actions šetří minuty. Po změně hlavní větve běží jen kontrola schémat a `pnpm test`, úplná sada se spouští ručně. Pull request sám nic nespustí, proto před ním projděte kontroly lokálně:

```sh
pnpm format:check
pnpm lint
pnpm typecheck
node tools/mcp-schemas.mjs --check
pnpm test
pnpm build
pnpm e2e
```

- `pnpm lint`, `pnpm typecheck` a `pnpm test` spouští i háček před každým commitem.
- Některé testy mají časový limit. Nepouštějte je současně s další náročnou úlohou.
- Před prvním `pnpm e2e` nainstalujte prohlížeč: `pnpm --filter @ed/web exec playwright install chromium`.
- Pokud na portu 4173 už něco běží, `pnpm e2e` to použije a nic nesestaví. Po změně kódu proto nejdřív spusťte `pnpm build`. Samotný `vite build` nestačí, chyběl by server MCP ke stažení.

### Online MCP

Bez Workeru se testy online MCP přeskočí. Port 4173 musí být volný. V prvním terminálu:

```sh
pnpm build
npx wrangler dev --port 4173 --local
```

Ve druhém terminálu (PowerShell):

```powershell
$env:LIVE_MCP = '1'; pnpm --filter @ed/web exec playwright test mcp.spec
```

## Měření výkonu

Měří se na vygenerovaných domech, žádná soukromá data nejsou potřeba:

| Velikost | Prvky | Hrany tras |
| -------- | ----: | ---------: |
| `dum`    |   202 |        712 |
| `velky`  |   903 |      2 184 |
| `limit`  | 1 001 |      4 900 |

```sh
pnpm perf dum                 # výpočty v Node
pnpm perf dum --navrh-tras    # i automatický návrh tras; u velikosti limit trvá minuty
pnpm build
pnpm perf:web limit           # editor v prohlížeči
```

`pnpm perf:web` přijme jako druhý parametr složku s jiným sestavením, takže jde porovnat stav před změnou a po ní. Měřte po jednom a na jinak nevytíženém počítači.

### Výsledky z 27. prosince 2026

Nejdelší blokace hlavního vlákna v ms, tedy doba, po kterou editor nereaguje (před změnou → po změně z [issue #92](https://github.com/hanzmi/elektrodesign/issues/92)):

| Akce              |     `dum` |     `velky` |     `limit` |
| ----------------- | --------: | ----------: | ----------: |
| otevření projektu | 338 → 146 | 1 658 → 397 | 7 645 → 968 |
| posun prvku       |  126 → 58 | 1 055 → 151 | 2 350 → 399 |
| úprava trasy      |  190 → 70 | 1 938 → 238 | 7 540 → 624 |
| přiblížení        |   65 → 69 |   203 → 136 |   976 → 423 |

- Jde o jeden počítač a jeden běh každé velikosti; posun je medián ze tří. Mezi běhy se časy liší i o desítky procent.
- Start se měřitelně nezměnil: podle běhu 0,4–0,7 s před změnou i po ní. Skriptů se při startu načte 2 437 kB místo 2 528 kB.
- Přepočet na pozadí trvá dál. U velikosti `limit` zabere první výpočet tras asi 5 s a automatický návrh tras asi 2 minuty, editor při tom reaguje a návrh jde zrušit.

### Posouvání a zoom, 28. prosince 2026

Před změnou vykreslování půdorysu → po ní, v ms. Medián ze tří běhů, u `limit` před změnou ze dvou, protože třetí nedoběhl:

| Měření                               |   `dum` |  `velky` |   `limit` |
| ------------------------------------ | ------: | -------: | --------: |
| přiblížení, nejdelší blokace         |  63 → 0 | 113 → 71 | 363 → 238 |
| plynulé přiblížení, nejdelší blokace |  53 → 0 |  74 → 57 | 389 → 173 |
| plynulé přiblížení, 95 % snímků do   | 33 → 17 |  50 → 17 |  325 → 17 |
| posouvání, nejdelší blokace          |   0 → 0 | 98 → 104 | 317 → 153 |
| posouvání, 95 % snímků do            | 50 → 17 |  83 → 17 |  301 → 67 |

- 60 snímků za sekundu znamená 17 ms na snímek. Blokace 0 znamená, že žádná úloha netrvala přes 50 ms.
- Příčina podle profilu: Konva kreslila každý úsek a uzel trasy jako samostatný tvar (u `limit` přes 26 tisíc uzlů) a React při každém pohybu myši nastavoval vlastnosti všech tvarů, i když se jen posouvalo.
- Trasy teď kreslí několik tvarů a vrstvy se překreslí, jen když se změní jejich vstupy. Trvá-li překreslení déle než 8 ms, během gesta se posouvá a zvětšuje hotový obraz a přesně se dokreslí 120 ms po gestu nebo před kliknutím. Do té doby může být obraz mírně rozostřený.
- Cíl 60 snímků za sekundu drží u `limit` zoom, posouvání ne: když gesto odkryje prázdný okraj, plátno se musí překreslit i během něj. Jedno překreslení trvá kolem 60 ms jen ve vykreslování Konvy, takže přesně kreslit každý snímek s ní u této velikosti nejde.
- Měření `limit` se občas zasekne, před změnou i po ní. Příčina není známá. Skript takový běh po 150 s ukončí s chybou, stačí ho zopakovat.
