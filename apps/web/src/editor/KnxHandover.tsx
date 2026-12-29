import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { downloadBytes } from '../file';
import { handoverCsv, handoverRows } from '../knxHandover';
import { useProjectStore } from '../store';

/** Seznam toho, co po importu skupinových adres zbývá nastavit v ETS ručně. */
export function KnxHandover() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button data-testid="knx-handover-open" onClick={() => setOpen(true)}>
        {t('knxHandover.open')}
      </button>
      <Dialog open={open} onOpenChange={(_, d) => !d.open && setOpen(false)}>
        <DialogSurface className="knx-ets-dialog knx-plan-dialog" data-testid="knx-handover-dialog">
          {open && <Body close={() => setOpen(false)} />}
        </DialogSurface>
      </Dialog>
    </>
  );
}

function Body(props: { close: () => void }) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const { byCode } = useCatalog();
  const itemOf = (c: string) => byCode.get(c) ?? null;
  const rows = handoverRows(p, itemOf);
  const columns = ['physical', 'device', 'where', 'what', 'addresses', 'dpt', 'note'] as const;
  return (
    <DialogBody>
      <DialogTitle>{t('knxHandover.title')}</DialogTitle>
      <DialogContent>
        <p className="hint">{t('knxHandover.hint')}</p>
        <div className="table-scroll">
          <table className="knx-ga" data-testid="knx-handover">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c}>{t(`knxHandover.${c}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const same =
                  i > 0 && rows[i - 1]!.physical === r.physical && rows[i - 1]!.device === r.device;
                return (
                  <tr key={i}>
                    {columns.map((c) => (
                      <td key={c}>{same && (c === 'physical' || c === 'device') ? '' : r[c]}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DialogContent>
      <DialogActions>
        <button
          data-testid="knx-handover-csv"
          onClick={() =>
            downloadBytes(
              new TextEncoder().encode(handoverCsv(p, itemOf)),
              `${t('knxHandover.fileName')}.csv`,
              'text/csv',
            )
          }
        >
          {t('knxHandover.csv')}
        </button>
        <button data-testid="knx-handover-close" onClick={props.close}>
          {t('knx.ets.close')}
        </button>
      </DialogActions>
    </DialogBody>
  );
}
