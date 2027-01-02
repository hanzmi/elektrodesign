# Referenční dům A1

Otevřete v aplikaci soubor `house.edc`. V náhledu 3D zapněte **Celá stavba**, poté přepněte na řez. Projekt slouží ke kontrole geometrie.

- Osy domu v přízemí vymezují 6 × 8 m. Garáž vlevo přidává 3,5 × 8 m. Otvor základové desky měří 300 × 300 mm.
- Patro má počátek v (2000, 0) mm a je otočené o 90°. Lokální bod (x, y) přejde na (2000 − y, x). Čistá podlaha je 3000 mm nad ±0.
- Střed okna patra má souřadnice (2000, 1500) mm. Parapet leží na +3900 mm a nadpraží na +5400 mm. Posun po stěně o 300 mm změní souřadnici Y na 1800 mm.
- MCP `space_check` s `scene=true` vrací geometrii v souřadnicích projektu. Pro řez stejnými souřadnicemi použijte `section.projectCoordinates=true`. Scéna se odvozuje při čtení a do EDC se neukládá.

Obnovení vzorku z kořene repozitáře

```sh
pnpm exec tsx -e "import {buildTwin} from './fixtures/twin/house';import {saveEdc} from './packages/io/src/index';import {writeFileSync} from 'node:fs';writeFileSync('fixtures/twin/house.edc',saveEdc(buildTwin()))"
```

# Přejímkové domy A a B

`acceptance.ts` staví oba domy po jednotlivých příkazech, `acceptance-a.edc` a `acceptance-b.edc` jsou hotové soubory k otevření. Vše je smyšlené.

- **A** je dům A1 s místnostmi, dvěma svítidly, tlačítkem a aktorem KNX, nábytkem, pozemkem, terasou, stromem a uloženým pohledem.
- **B** stojí ve svahu, má šikmou stěnu, výklenek a patro otočené o 12°. Schválně mu chybí sklon střechy a sever.

Po změně `acceptance.ts` soubory přepíše `UPDATE_FIXTURES=1 npx vitest run apps/web/src/acceptance.test.ts`.
