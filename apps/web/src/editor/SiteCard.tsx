import {
  SITE_FIELDS,
  type SiteCard as Card,
  type SiteParty,
  emptySite,
  previousEntry,
  saveSite,
} from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { today } from './DiaryForm';
import { Rows, Text } from './diaryRows';

/** Karta stavby: údaje zadané jednou a historie jejich změn. */
export function SiteCard({ done }: { done: () => void }) {
  const { t } = useTranslation();
  const { project, dispatch } = useProjectStore();
  const { log, ...saved } = project.site ?? { ...emptySite(), name: project.name, log: [] };
  const [card, setCard] = useState<Card>(saved);
  const [author, setAuthor] = useState(
    log.at(-1)?.author ?? previousEntry(project.diary ?? [], today())?.author ?? '',
  );
  const [error, setError] = useState('');
  const set = (c: Partial<Card>) => setCard((old) => ({ ...old, ...c }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        try {
          dispatch(saveSite({ card, author, at: new Date().toISOString() }));
          done();
        } catch {
          setError(t('site.invalid'));
        }
      }}
    >
      <div className="diary-line">
        {SITE_FIELDS.map((field) => (
          <Text
            key={field}
            label={t(`site.field.${field}`)}
            value={card[field]}
            {...(field === 'permitDate' ? { type: 'date' as const } : {})}
            onChange={(value) => set({ [field]: value })}
          />
        ))}
      </div>
      <Rows<SiteParty>
        label={t('site.field.parties')}
        add={t('site.addParty')}
        items={card.parties}
        blank={() => ({ role: '', name: '', duty: '', licence: '', contact: '' })}
        onChange={(parties) => set({ parties })}
      >
        {(p, change) =>
          (['role', 'name', 'duty', 'licence', 'contact'] as const).map((k) => (
            <Text
              key={k}
              label={t(`site.party.${k}`)}
              value={p[k]}
              onChange={(value) => change({ [k]: value })}
            />
          ))
        }
      </Rows>
      <Rows<Card['docs'][number]>
        label={t('site.field.docs')}
        add={t('site.addDoc')}
        items={card.docs}
        blank={() => ({ name: '', where: '' })}
        onChange={(docs) => set({ docs })}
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
            {/^https:\/\//.test(d.where) && (
              <a href={d.where} target="_blank" rel="noopener noreferrer">
                {t('site.openDoc')}
              </a>
            )}
          </>
        )}
      </Rows>
      <Text wide label={t('site.author')} value={author} onChange={setAuthor} />
      {error && <p role="alert">{error}</p>}
      <div className="diary-save">
        <button type="submit" className="primary">
          {t('site.save')}
        </button>
      </div>
      {log.length > 0 && (
        <details>
          <summary>{t('site.log', { n: log.length })}</summary>
          <ul>
            {[...log].reverse().map((l, i) => (
              <li key={i}>
                {new Date(l.at).toLocaleString('cs-CZ')} {l.author && `· ${l.author} `}·{' '}
                {t(`site.field.${l.field}`)}: {l.before || '—'} → {l.after || '—'}
              </li>
            ))}
          </ul>
        </details>
      )}
    </form>
  );
}
