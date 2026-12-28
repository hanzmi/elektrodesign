import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function DiaryPhoto({ bytes }: { bytes: Uint8Array | undefined }) {
  const { t } = useTranslation();
  const [url, set] = useState('');
  useEffect(() => {
    if (!bytes) return;
    const src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }));
    set(src);
    return () => URL.revokeObjectURL(src);
  }, [bytes]);
  return bytes && url ? (
    <a href={url} target="_blank" rel="noopener noreferrer">
      <img src={url} alt={t('diary.photo')} />
    </a>
  ) : (
    <span>{t('diary.photoMissing')}</span>
  );
}
