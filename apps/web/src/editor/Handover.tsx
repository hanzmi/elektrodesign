import {
  type Contract,
  type ContractInput,
  contractDefects,
  contractSummary,
  saveContract,
  warrantyEnd,
} from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { attempt } from './attempt';
import { today } from './DiaryForm';
import { Num, Text } from './diaryRows';
import { Area, FormEnd, type FormProps, useForm } from './siteForm';
import { shortDay } from './siteText';

/** Předání díla: den, záruka, předané doklady a protokol k podpisu s vadami smlouvy. */
export function Handover({
  contract,
  onDirty,
  onBack,
  onDone,
}: FormProps & { contract: Contract }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [busy, setBusy] = useState(false);
  const { v, set, dirty, error, setError } = useForm(
    {
      doneOn: contract.doneOn || today(),
      warrantyMonths: contract.warrantyMonths,
      handover: contract.handover,
    },
    onDirty,
  );
  const next: Contract = { ...contract, ...v };
  const until = warrantyEnd(next);
  const defects = contractDefects(p, contract.id);
  const pending = contractSummary(p, contract, today()).pending;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const { changes, payments, ...head } = next;
        void [changes, payments];
        const problem = attempt(saveContract(head satisfies ContractInput));
        if (problem) setError(problem);
        else onDone();
      }}
    >
      <h3>{t('handover.title', { name: contract.name })}</h3>
      <div className="diary-line">
        <Text
          label={t('contract.doneOn')}
          type="date"
          value={v.doneOn}
          onChange={(doneOn) => set({ doneOn })}
        />
        <Num
          label={t('contract.warrantyMonths')}
          value={v.warrantyMonths}
          max={1200}
          onChange={(n) => set({ warrantyMonths: n ? Math.max(1, Math.round(n)) : null })}
        />
      </div>
      <small>
        {until ? t('contract.warrantyUntil', { date: shortDay(until) }) : t('handover.noWarranty')}
      </small>
      <Area
        label={t('handover.items')}
        value={v.handover}
        onChange={(handover) => set({ handover })}
      />
      <strong>{t('handover.defects')}</strong>
      {defects.length ? (
        <ul className="diary-next">
          {defects.map((x) => (
            <li key={x.id}>
              {[x.name, x.due && `${t('defect.due')} ${shortDay(x.due)}`]
                .filter(Boolean)
                .join(' · ')}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t('handover.noDefects')}</p>
      )}
      {pending > 0 && <p className="diary-missing">{t('handover.pending', { n: pending })}</p>}
      <div className="diary-quick">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError('');
            import('../export/handover-pdf')
              .then((m) => m.handoverPdf(p, next, t))
              .catch(() => setError(t('handover.pdfError')))
              .finally(() => setBusy(false));
          }}
        >
          {t('handover.pdf')}
        </button>
      </div>
      <small>{t('handover.hint')}</small>
      <FormEnd save={t('handover.save')} error={error} onBack={() => onBack(dirty)} />
    </form>
  );
}
