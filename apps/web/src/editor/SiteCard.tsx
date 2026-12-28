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
import { attempt } from './attempt';
import { today } from './DiaryForm';
import { SiteDocs } from './SiteDocs';
import { SiteMap } from './SiteMap';
import { Rows, Text } from './diaryRows';
import { Action, Notice } from '../ui/controls';

/** Karta stavby: údaje zadané jednou a historie jejich změn. */
export function SiteCard({ done }: { done: () => void }) {
  const { t } = useTranslation();
  const { project } = useProjectStore();
  const { log, ...saved } = project.site ?? { ...emptySite(), name: project.name, log: [] };
  const [card, setCard] = useState<Card>(saved);
  const [author, setAuthor] = useState(
    log.at(-1)?.author ?? previousEntry(project.diary ?? [], today())?.author ?? '',
  );
  const [error, setError] = useState('');
  const [map, setMap] = useState(false);
  const set = (c: Partial<Card>) => setCard((old) => ({ ...old, ...c }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (attempt(saveSite({ card, author, at: new Date().toISOString() })))
          setError(t('site.invalid'));
        else done();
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
      <div className="site-place">
        <div className="diary-quick">
          <button type="button" aria-expanded={map} onClick={() => setMap(!map)}>
            {t(map ? 'siteMap.close' : card.place ? 'siteMap.change' : 'siteMap.open')}
          </button>
          {card.place && (
            <Action kind="danger" onClick={() => setCard(({ place: _, ...rest }) => rest)}>
              {t('siteMap.remove')}
            </Action>
          )}
        </div>
        {card.place && (
          <span>
            {t('siteMap.chosen', {
              lat: card.place.lat.toLocaleString('cs-CZ', { minimumFractionDigits: 5 }),
              lon: card.place.lon.toLocaleString('cs-CZ', { minimumFractionDigits: 5 }),
            })}
          </span>
        )}
        {map && (
          <SiteMap
            place={card.place}
            address={card.address}
            onChange={(place, address) =>
              // vyplněnou adresu výběr nepřepíše
              setCard((old) => ({ ...old, place, address: old.address || address || '' }))
            }
          />
        )}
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
      <SiteDocs docs={card.docs} onChange={(docs) => set({ docs })} />
      <Text wide label={t('site.author')} value={author} onChange={setAuthor} />
      {error && <Notice kind="error">{error}</Notice>}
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
