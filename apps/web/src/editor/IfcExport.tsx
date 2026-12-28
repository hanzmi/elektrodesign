import { writeIfc } from '@ed/io';
import { useTranslation } from 'react-i18next';
import { downloadBytes, projectFileName } from '../file';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';

/** Stavba do IFC pro jiné programy. */
export function IfcExport() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  return (
    <Action
      data-testid="ifc-export"
      reason={p.floorOrder.length ? undefined : t('home.need.floor')}
      onClick={() => {
        const { text } = writeIfc(p, new Date().toISOString().slice(0, 19));
        downloadBytes(
          new TextEncoder().encode(text),
          projectFileName(p.name).replace(/\.edc$/, '.ifc'),
          'application/x-step',
        );
      }}
    >
      {t('ifc.save')}
    </Action>
  );
}
