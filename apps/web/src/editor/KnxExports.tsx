import type { ControlFunction } from '@ed/core';
import { groupAddressCsv, groupAddressXml } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { downloadBytes } from '../file';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { KnxHandover } from './KnxHandover';

/** Skupinové adresy pro ETS a seznam ručních kroků. */
export function KnxExports() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const empty = Object.keys(p.groupAddresses).length ? undefined : t('knx.gaEmpty');
  return (
    <>
      {(['csv', 'xml'] as const).map((format) => (
        <Action
          key={format}
          data-testid={format === 'csv' ? 'knx-export' : 'knx-export-xml'}
          reason={empty}
          onClick={() => {
            const options = {
              functionName: (f: ControlFunction) => t(`link.function.${f}`),
              itemOf: (c: string) => byCode.get(c) ?? null,
              verifyText: t('knx.verify'),
            };
            const text =
              format === 'csv' ? groupAddressCsv(p, options) : groupAddressXml(p, options);
            downloadBytes(
              new TextEncoder().encode(text),
              `${t('knx.fileName')}.${format}`,
              format === 'csv' ? 'text/csv' : 'application/xml',
            );
          }}
        >
          {t(format === 'csv' ? 'knx.export' : 'knx.exportXml')}
        </Action>
      ))}
      <KnxHandover />
    </>
  );
}
