import type { SiteCard } from '@ed/core';
import { useTranslation } from 'react-i18next';
import { Rows, Text } from './diaryRows';

type Doc = SiteCard['docs'][number];
/** Dokumenty, revizní zprávy a záruky: název, odkaz nebo uložení a konec platnosti. */
export function SiteDocs({ docs, onChange }: { docs: Doc[]; onChange: (docs: Doc[]) => void }) {
  const { t } = useTranslation();
  return (
    <Rows<Doc>
      label={t('site.field.docs')}
      add={t('site.addDoc')}
      items={docs}
      blank={() => ({ name: '', where: '' })}
      onChange={onChange}
    >
      {(d, change) => (
        <>
          <Text
            label={t('site.docName')}
            required
            value={d.name}
            onChange={(name) => change({ name })}
          />
          <Text
            label={t('site.docWhere')}
            maxLength={1000}
            value={d.where}
            onChange={(where) => change({ where })}
          />
          <Text
            label={t('site.docUntil')}
            type="date"
            value={d.until ?? ''}
            onChange={(until) => change({ until: until || undefined })}
          />
          {/^https:\/\//.test(d.where) && (
            <a href={d.where} target="_blank" rel="noopener noreferrer">
              {t('site.openDoc')}
            </a>
          )}
        </>
      )}
    </Rows>
  );
}
