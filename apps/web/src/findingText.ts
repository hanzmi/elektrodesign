import cs from './locales/cs.json';
export function findingText(code: string, params: Record<string, unknown>, cable = false) {
  const dict: Record<string, unknown> = cable ? cs.cable.finding : cs.findings;
  const message = dict[code];
  return typeof message === 'string'
    ? message.replace(/{{(\w+)}}/g, (_, k: string) => String(params[k] ?? '—'))
    : code;
}
import type { CableRow } from '@ed/electrical';
import type { FindingSeverity } from '@ed/rules';
export function cableIssues(c: CableRow) {
  const codes = new Set(c.findings);
  if (c.status === 'noRoute') codes.add('noRoute');
  if (codes.has('lintelConflict')) codes.delete('noRoute');
  return [...codes].map((code) => {
    const severity: FindingSeverity =
      code === 'noRoute' || code === 'lintelConflict'
        ? 'error'
        : code === 'free' || code === 'directPlane'
          ? 'info'
          : 'warning';
    return { code, severity };
  });
}

export function remedy(code: string) {
  switch (code) {
    case 'noRating':
      return 'Doplňte jmenovitý proud v rozvaděči po ověření dimenzování.';
    case 'reservesMissing':
      return 'V záložce Kabely nastavte rezervu v krabici a rozvaděči.';
    case 'voltageDropOver':
    case 'voltageDropOverPartial':
      return 'Zvětšete průřez, zkraťte trasu nebo rozdělte obvod. Vstupy jsou v záložce Kabely, Dimenzování.';
    case 'cableOverIz':
      return 'Zvětšete průřez, změňte uložení nebo zvolte menší jistič. Vstupy jsou v záložce Kabely, Dimenzování.';
    case 'sizingUnknown':
      return 'V záložce Kabely, Dimenzování doplňte údaje uvedené u kabelů.';
    case 'mainBreakerOver':
      return 'Vyvažte fáze, snižte soudobý příkon nebo zvolte větší hlavní jistič. Podklady jsou v rozvaděči, Bilance.';
    case 'loopOver':
    case 'measuredLoopOver':
      return 'Zvětšete průřez, zkraťte obvod, zvolte jistič s nižším vypínacím proudem nebo přidejte chránič. Vstupy jsou v rozvaděči, Ochrany.';
    case 'breakingOver':
      return 'Zvolte jistič s větší vypínací schopností, nebo doložte záložní ochranu podle výrobce v rozvaděči, Ochrany.';
    case 'selectivityRating':
    case 'selectivityPartial':
      return 'Zvolte jinou dvojici jističů podle tabulek selektivity výrobce.';
    case 'spdFuse':
    case 'spdIsccr':
    case 'spdUncoordinated':
      return 'Upravte předjištění nebo zvolte jiný SPD podle údajů výrobce.';
    case 'protectionUnknown':
      return 'V rozvaděči, Ochrany doplňte údaje o síti, měření a doklady výrobce.';
    case 'noPhase':
      return 'Vyberte fázi vývodu v tabulce obvodů.';
    case 'socketNoRcd':
      return 'Ověřte návrh ochrany a přiřaďte vhodný chránič.';
    case 'missingValue':
      return 'V profilu pravidel doplňte ověřenou hodnotu.';
    case 'gaMissingStatus':
      return 'V záložce KNX doplňte skupinové adresy z návrhu, nebo ověřte, zda přístroj stav vysílá.';
    case 'gaMissingDpt':
    case 'gaDptMismatch':
      return 'Srovnejte datový typ s komunikačním objektem přístroje v ETS.';
    case 'gaInvalid':
    case 'gaDuplicate':
      return 'V záložce KNX zadejte volnou adresu v platném rozsahu.';
    case 'gaUnlinked':
      return 'Přiřaďte funkci klávese (šablona místnosti nebo okno Připojit k), jinak ji ovládá jen vizualizace.';
    case 'linkNoTarget':
      return 'Vazbu u ovladače smažte, nebo ji veďte na obsazený kanál.';
    case 'fnScopeMissing':
    case 'fnNoMembers':
    case 'fnStateUnsupported':
    case 'fnSceneUnknown':
    case 'fnDelayTarget':
      return 'Upravte funkci v záložce KNX, Centrální funkce, scény a časování.';
    case 'fnNoAddress':
      return 'V záložce KNX použijte Navrhnout adresy a vazby.';
    case 'cctSplitKeys':
      return 'Pásek ovládejte jako jedno světlo: jedna klávesa pro jas, teplotu bílé řiďte skupinovou adresou teploty.';
    case 'paInvalid':
    case 'paDuplicate':
      return 'Dejte přístroji volnou fyzickou adresu v platném rozsahu.';
    case 'busSegmentFull':
      return 'Rozdělte linii na další segment nebo linii, případně v katalogu doplňte ověřený typ TP1.';
    case 'busLineFull':
      return 'Část přístrojů přesuňte na další linii.';
    default:
      return '';
  }
}
