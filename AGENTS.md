# ElektroDesign a MCP

Každá nová projektová funkce musí mít rozhraní pro online MCP bez ovládání GUI a test bez DOM.

- Pro nový příkaz použij `defineCommand(type, apply, z.strictObject(...))`. Vstup musí být reprezentovatelný jako JSON Schema. Registruj příkaz i při startu aplikace bez otevření panelu. MCP jej nabídne přes `list_editor_commands` a `preview_edit` (entity `command`, action `update`, data `{type,payload}`). Seznam `LegacyCommand` je uzavřený. Nepřidávej výjimky pro nové příkazy.
- Při rozšíření existujícího příkazu aktualizuj i vstupy a výstupy MCP. V `mcpEdit.ts` zkontroluj rozdíl před a po, zámky a vazby nových entit.
- Výpočty sdílej mezi editorem a MCP. Dotazy a složené návrhy deklaruj v `apps/web/src/mcpFeatures.ts` a implementuj v `mcpHandlers.ts`. Čtení musí být bez vedlejších účinků. Návrhy vracejí operace pro stejný schvalovací postup jako `preview_edit`.
- Definice starších nástrojů jsou v `mcpTools.ts`, zpracování požadavků a schvalování v `mcpSession.ts` (bez DOM, testy v `mcpSession.test.ts`). `LiveMcp.tsx` řeší jen spojení a zobrazení.
- Novou obrazovku, tlačítko, export, import, automatický návrh, příkaz nebo nástroj zařaď do `tools/mcp/scenarios.ts`. Bez náhrady přes MCP uveď důvod výjimky (`except`) nebo přiznanou mezeru (`gap`). Hlídá to `tools/mcp/coverage.test.ts`. Potom spusť `pnpm mcp:docs`, který přegeneruje `docs/mcp-nastroje.md`.
- Zachovej schválení uživatelem, kontrolu zastarání, ochranu zámků a vrácení návrhu. Schválení, odemykání, smazání projektu, klíče a správa oprávnění zůstávají mimo MCP.

## Kontrola starších příkazů a úspora Actions

- Po změně parametrů starších příkazů spusť `node tools/mcp-schemas.mjs` a zkontroluj změny v `legacyInputs.ts`. Vygenerovaná schémata ověřují tvar dat. Pravidla editoru, kontrola zámků a validace projektu platí dál.
- Ověř `node tools/mcp-schemas.mjs --check` lokálně. Testy a sestavení dělej lokálně před publikováním. GitHub Actions spouští krátkou kontrolu po změně hlavní větve a úplnou sadu pouze ručně.
- Postup lokálních testů včetně online MCP a měření výkonu je v `README.md`.
