import { useTranslation } from 'react-i18next';
import { cableWorkbook } from '../bom-export';
import { useCatalog } from '../catalog';
import { XLSX_MIME, downloadBytes } from '../file';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { useCableTable } from './routing';

/** Kabelová tabulka celého projektu do XLSX. */
export function CableExport() {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const { catalog } = useCatalog();
  const { rows } = useCableTable();
  return (
    <Action
      data-testid="cables-export"
      reason={rows.length ? undefined : t('cables.none')}
      onClick={() => {
        const bytes = cableWorkbook(project, catalog, t);
        if (bytes) downloadBytes(bytes, 'kabelova-tabulka.xlsx', XLSX_MIME);
      }}
    >
      {t('cables.export')}
    </Action>
  );
}
