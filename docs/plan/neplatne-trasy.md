# Trasy neplatné po posunutí

Délky nezamčených kabelů se počítají živě, po posunutí prvku tedy sedí. Na starém místě ale zůstávají nakreslené a navržené trasy a uložené cesty zamčených kabelů. Kontroly to poznají ze současné polohy, do projektu se nic neukládá: po vrácení na místo nebo po opravě nález sám zmizí.

| Nález          | Kdy                                                                                                                                 | Závažnost  | Oprava                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------- |
| `frozenMoved`  | Konec uložené cesty zamčeného kabelu je od prvku nebo cíle dál než 50 mm, i na výšku.                                               | upozornění | U kabelu Uložit současnou cestu, nebo ho odemknout. |
| `farFromRoute` | Přívod k trase z automatického návrhu je delší než odstup od stěny + 1000 mm. Delší odbočku návrh nikdy nenechá.                    | upozornění | Navrhnout trasy znovu.                              |
| `routeUnused`  | Úsekem návrhu, na který uživatel nesáhl, nevede žádný kabel, nebo jeho volný konec přečnívá o víc než 300 mm. Jeden nález na trasu. | rada       | Navrhnout trasy znovu.                              |
| `routeOffWall` | Úsek v drážce, příčce, liště nebo žlabu byl nakreslený po stěně a u žádné stěny už neleží.                                          | upozornění | Posunout body na stěnu, nebo úsek smazat.           |

Meze 50, 300 a 1000 mm jsou volba návrhu, ne hodnoty z normy. Nálezy jsou i ve `validate_project` v MCP. Kód: `packages/electrical/src/routing/stale.ts` a `route.ts`.

## Meze

- Automatika nic nepřepisuje, trasy se změní až po novém návrhu a jeho použití.
- Nepoužitou trasu nakreslenou uživatelem nehlásí.
- Novou stěnu přes trasu hlásí kontrola prostupů, ne tyhle nálezy.
- Potrubí vody, topení a větrání se nekontroluje.

Nápad označit spoje po přesunu za zastaralé je z projektu autocad-electrical-mcp (MIT), kód je vlastní.
