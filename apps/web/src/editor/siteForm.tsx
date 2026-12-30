import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readPdfFile } from '../pdfFile';
import { useProjectStore } from '../store';

export interface FormProps {
  onDirty: (dirty: boolean) => void;
  onBack: (dirty: boolean) => void;
  onDone: () => void;
}
/** Rozepsaný formulář: hodnoty, důvod odmítnutí a hlášení, že je co ztratit. */
export function useForm<T extends object>(
  initial: T | (() => T),
  onDirty: (dirty: boolean) => void,
) {
  const [v, setV] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const set = (c: Partial<T>) => {
    setV((old) => ({ ...old, ...c }));
    setDirty(true);
    onDirty(true);
  };
  return { v, set, dirty, error, setError };
}

export function Area({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label>
      {label}
      <textarea
        rows={3}
        maxLength={4000}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** Chyba, uložení a návrat pod formulářem. */
export function FormEnd({
  save,
  error,
  busy = false,
  onBack,
}: {
  save: string;
  error: string;
  busy?: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <div className="diary-save">
        <button type="submit" className="primary" disabled={busy}>
          {save}
        </button>
        <button type="button" onClick={onBack}>
          {t('inspection.back')}
        </button>
      </div>
    </>
  );
}

interface Attachment {
  assetId: string;
  name: string;
}
/** Příloha PDF formuláře. `store` volejte před příkazem, který na ni odkáže. */
export function usePdf(
  folder: 'offers' | 'contracts',
  value: Attachment | undefined,
  onChange: (attachment: Attachment | undefined) => void,
  onError: (text: string) => void,
) {
  const { t } = useTranslation();
  const addAsset = useProjectStore((s) => s.addAsset);
  const [reading, setReading] = useState(false);
  const pending = useRef<Uint8Array | null>(null);
  return {
    reading,
    // soubor musí být v projektu dřív než odkaz na něj, jinak by ho automatické uložení minulo
    store: () => {
      if (value && pending.current) addAsset(value.assetId, pending.current);
    },
    field: (label: string) => (
      <>
        <label>
          {label}
          <input
            type="file"
            accept="application/pdf,.pdf,image/jpeg,.jpg,.jpeg,image/png,.png"
            disabled={reading}
            onChange={async (e) => {
              const file = e.currentTarget.files?.[0];
              if (!file) return;
              e.currentTarget.value = '';
              onError('');
              setReading(true);
              try {
                const read = await readPdfFile(file);
                if (typeof read === 'string') return onError(t(`invoice.${read}`));
                pending.current = read.bytes;
                onChange({ name: read.name, assetId: `${folder}/${crypto.randomUUID()}.pdf` });
              } catch {
                onError(t('invoice.badPdf'));
              } finally {
                setReading(false);
              }
            }}
          />
        </label>
        {reading && <p role="status">{t('bid.reading')}</p>}
        {value && (
          <p>
            {value.name}{' '}
            <button
              type="button"
              onClick={() => {
                pending.current = null;
                onChange(undefined);
              }}
            >
              {t('invoice.detach')}
            </button>
          </p>
        )}
      </>
    ),
  };
}
