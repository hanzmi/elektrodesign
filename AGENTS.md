# ElektroDesign a MCP

Každá nová projektová funkce musí mít rozhraní pro online MCP bez ovládání GUI a test bez DOM.

- Pro nový příkaz použij `defineCommand(type, apply, z.strictObject(...))`. Vstup musí být reprezentovatelný jako JSON Schema. Registruj příkaz i při startu aplikace bez otevření panelu. MCP jej nabídne přes `list_editor_commands` a `preview_edit` (entity `command`, action `update`, data `{type,payload}`). Seznam `LegacyCommand` je uzavřený. Nepřidávej výjimky pro nové příkazy.
- Při rozšíření existujícího příkazu aktualizuj i vstupy a výstupy MCP. V `mcpEdit.ts` zkontroluj rozdíl před a po, zámky a vazby nových entit.
- Výpočty sdílej mezi editorem a MCP. Dotazy a složené návrhy deklaruj v `apps/web/src/mcpFeatures.ts` a implementuj v `mcpHandlers.ts`. Čtení musí být bez vedlejších účinků. Návrhy vracejí operace pro stejný schvalovací postup jako `preview_edit`.
- Zachovej schválení uživatelem, kontrolu zastarání, ochranu zámků a vrácení návrhu. Schválení, odemykání, smazání projektu, klíče a správa oprávnění zůstávají mimo MCP.
