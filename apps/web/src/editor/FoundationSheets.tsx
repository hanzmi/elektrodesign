import { ASSEMBLY_GROUPS, ASSEMBLY_PAPERS, type SheetGroup } from '@ed/electrical';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';

/** Montážní listy v PDF; listy skládá stejná funkce jako přes MCP. */
export function FoundationSheets({ stage }: { stage: number | 'none' | null }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [group, setGroup] = useState<SheetGroup | ''>('');
  const [paper, setPaper] = useState<(typeof ASSEMBLY_PAPERS)[number]>('A4');
  const [landscape, setLandscape] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const save = async () => {
    setBusy(true);
    setMessage('');
    try {
      const { exportAssemblyPdf } = await import('../export/foundation-sheets');
      const n = await exportAssemblyPdf(
        p,
        { groups: group ? [group] : null, stage, paper, landscape },
        t,
      );
      setMessage(t(n ? 'foundation.assembly.saved' : 'foundation.assembly.empty', { n }));
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-testid="foundation-sheets">
      <h5>{t('foundation.assembly.heading')}</h5>
      <div className="heat-fields">
        <label>
          {t('foundation.assembly.what')}
          <select
            data-testid="sheets-group"
            value={group}
            onChange={(e) => setGroup(e.target.value as SheetGroup | '')}
          >
            <option value="">{t('foundation.assembly.all')}</option>
            {ASSEMBLY_GROUPS.map((g) => (
              <option key={g} value={g}>
                {t(`foundation.assembly.groups.${g}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('foundation.assembly.paper')}
          <select
            data-testid="sheets-paper"
            value={`${paper}${landscape ? '-' : ''}`}
            onChange={(e) => {
              setPaper(e.target.value.startsWith('A3') ? 'A3' : 'A4');
              setLandscape(e.target.value.endsWith('-'));
            }}
          >
            {ASSEMBLY_PAPERS.flatMap((v) => [
              <option key={v} value={v}>
                {t('foundation.assembly.portrait', { v })}
              </option>,
              <option key={`${v}-`} value={`${v}-`}>
                {t('foundation.assembly.landscape', { v })}
              </option>,
            ])}
          </select>
        </label>
      </div>
      <Action small data-testid="sheets-pdf" disabled={busy} onClick={() => void save()}>
        {t(busy ? 'foundation.assembly.busy' : 'foundation.assembly.download')}
      </Action>
      {message && (
        <p role="status" data-testid="sheets-message">
          {message}
        </p>
      )}
    </div>
  );
}
