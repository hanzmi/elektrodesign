import {
  PHOTO_PHASES,
  PHOTO_TRADES,
  type SitePlace,
  atPlace,
  coverPairs,
  sitePhotos,
} from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { DiaryPhoto } from './DiaryPhoto';
import { Choice } from './diaryRows';
import { photoText } from './siteText';

/** Fotky ze všech zápisů s filtrem a dvojicemi před zakrytím a po něm. */
export function DiaryPhotos({
  place,
  onEntry,
}: {
  place: SitePlace;
  onEntry: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { project, assets } = useProjectStore();
  const [trade, setTrade] = useState('');
  const [phase, setPhase] = useState('');
  const near = sitePhotos(project).filter(
    (x) => atPlace(x, place) && (!trade || x.trade === trade),
  );
  const list = near.filter((x) => !phase || x.phase === phase);
  const pairs = coverPairs(near);
  const all = [['', t('photo.all')]] as const;
  return (
    <>
      <div className="diary-line">
        <Choice<string>
          label={t('photo.trade')}
          value={trade}
          options={[...all, ...PHOTO_TRADES.map((k) => [k, t(`photo.trades.${k}`)] as const)]}
          onChange={setTrade}
        />
        <Choice<string>
          label={t('photo.phase')}
          value={phase}
          options={[...all, ...PHOTO_PHASES.map((k) => [k, t(`photo.phases.${k}`)] as const)]}
          onChange={setPhase}
        />
      </div>
      {!phase &&
        pairs.map(({ before, after }) => (
          <figure key={before.key} className="diary-pair">
            {[before, after].map((x) => (
              <div key={x.key}>
                <strong>{t(`photo.phases.${x.phase!}`)}</strong>
                <DiaryPhoto bytes={assets[x.key]} />
              </div>
            ))}
            <figcaption>{photoText(project, before, t)}</figcaption>
          </figure>
        ))}
      {!list.length && <p>{t('photo.none')}</p>}
      <div className="diary-gallery">
        {list.map((x) => (
          <div key={x.key}>
            <DiaryPhoto bytes={assets[x.key]} />
            <small>{photoText(project, x, t)}</small>
            <button onClick={() => onEntry(x.entry.id)}>{t('photo.entry')}</button>
          </div>
        ))}
      </div>
    </>
  );
}
