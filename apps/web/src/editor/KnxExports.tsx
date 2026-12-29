import { etsExportSummary } from '@ed/electrical';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { downloadBytes } from '../file';
import { etsFile } from '../knxParticipants';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { KnxHandover } from './KnxHandover';
import './knx.css';

/** Skupinové adresy pro ETS, seznam ručních kroků a co soubor přenese; stejné v Domů i v KNX. */
export function KnxExports() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const itemOf = (c: string) => byCode.get(c) ?? null;
  const sum = useMemo(() => etsExportSummary(p, (c) => byCode.get(c) ?? null), [p, byCode]);
  const missing = (
    [
      ['invalid', sum.invalid],
      ['withoutDpt', sum.withoutDpt],
      ['commands', sum.commandsWithoutAddress],
    ] as const
  ).filter(([, count]) => count > 0);
  const empty = Object.keys(p.groupAddresses).length ? undefined : t('knx.gaEmpty');
  return (
    <>
      {(['csv', 'xml'] as const).map((format) => (
        <Action
          key={format}
          data-testid={format === 'csv' ? 'knx-export' : 'knx-export-xml'}
          reason={empty}
          onClick={() => {
            downloadBytes(
              new TextEncoder().encode(etsFile(p, format, itemOf)),
              `${t('knx.fileName')}.${format}`,
              format === 'csv' ? 'text/csv' : 'application/xml',
            );
          }}
        >
          {t(format === 'csv' ? 'knx.export' : 'knx.exportXml')}
        </Action>
      ))}
      <KnxHandover />
      <details className="ets-transfer" data-testid="ets-transfer">
        <summary>{t('knx.transfer.title')}</summary>
        <p>{t('knx.transfer.yes', { count: sum.addresses })}</p>
        <p>{t('knx.transfer.no')}</p>
        <p>{t('knx.transfer.formats')}</p>
        {missing.map(([k, count]) => (
          <p key={k} className="knx-issue" data-code={k}>
            {t(`knx.transfer.${k}`, { count })}
          </p>
        ))}
      </details>
    </>
  );
}
