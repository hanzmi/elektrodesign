import {
  INSPECTION_KINDS,
  type Inspection,
  type InspectionInput,
  type SitePlace,
  atPlace,
  consentBlocks,
  openDefects,
  removeInspection,
  saveInspection,
  setCoverConsent,
  sitePhotos,
} from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { NameField } from './Contacts';
import { attempt } from './attempt';
import { today } from './DiaryForm';
import { DiaryPhoto } from './DiaryPhoto';
import { PlaceFields } from './PlaceFields';
import { Check, Choice, Rows, Text } from './diaryRows';
import { consentText, inspectionName, longDay, photoText, placeText } from './siteText';
import { Action } from '../ui/controls';

/** Kontroly před zakrytím a výslovný souhlas s ním. */
export function Inspections({ place }: { place: SitePlace }) {
  const { t } = useTranslation();
  const { project, dispatch } = useProjectStore();
  const [editing, edit] = useState<InspectionInput | null>(null);
  if (editing) return <InspectionForm value={editing} done={() => edit(null)} />;
  const list = (project.inspections ?? [])
    .filter((i) => atPlace(i, place))
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <>
      <button
        className="primary diary-add"
        onClick={() =>
          edit({
            kind: 'electrical',
            name: '',
            date: today(),
            floorId: place.floorId ?? null,
            roomId: place.roomId ?? null,
            wallId: place.wallId ?? null,
            result: 'pending',
            responsible: '',
            note: '',
            defects: [],
            photos: [],
            entryId: null,
          })
        }
      >
        {t('inspection.add')}
      </button>
      {!list.length && <p>{t('inspection.none')}</p>}
      {list.map((i) => (
        <article key={i.id}>
          <div className="diary-bar">
            <strong>{inspectionName(i, t)}</strong>
            <div>
              <button
                onClick={() => {
                  const input: Partial<Inspection> = { ...i };
                  delete input.consent;
                  edit(input as InspectionInput);
                }}
              >
                {t('inspection.edit')}
              </button>{' '}
              <Action
                kind="danger"
                onClick={() => {
                  if (window.confirm(t('inspection.removeAsk')))
                    dispatch(removeInspection({ id: i.id }));
                }}
              >
                {t('action.delete')}
              </Action>
            </div>
          </div>
          <small>
            {[longDay(i.date), placeText(project, i, t), i.responsible].filter(Boolean).join(' · ')}
          </small>
          <p>
            {t(`inspection.results.${i.result}`)}
            {openDefects(i).length > 0 &&
              `, ${t('inspection.openN', { n: openDefects(i).length })}`}
          </p>
          {i.note && <p style={{ whiteSpace: 'pre-wrap' }}>{i.note}</p>}
          <Consent item={i} />
        </article>
      ))}
    </>
  );
}

function Consent({ item: i }: { item: Inspection }) {
  const { t } = useTranslation();
  const { dispatch } = useProjectStore();
  const [by, setBy] = useState(i.responsible);
  const blocks = consentBlocks(i);
  const set = (who: string | null) =>
    dispatch(setCoverConsent({ id: i.id, by: who, at: new Date().toISOString() }));
  return (
    <div className="diary-consent">
      <strong>{consentText(i, t)}</strong>
      {i.consent ? (
        <button onClick={() => set(null)}>{t('inspection.revoke')}</button>
      ) : blocks.length ? (
        <small>
          {t('inspection.blocked', {
            list: blocks.map((b) => t(`inspection.block.${b}`)).join(', '),
          })}
        </small>
      ) : (
        <>
          <Text label={t('inspection.by')} value={by} onChange={setBy} />
          <button disabled={!by.trim()} onClick={() => set(by)}>
            {t('inspection.consent')}
          </button>
        </>
      )}
    </div>
  );
}

function InspectionForm({ value, done }: { value: InspectionInput; done: () => void }) {
  const { t } = useTranslation();
  const { project, assets } = useProjectStore();
  const [v, setV] = useState(value);
  const [error, setError] = useState('');
  const set = (c: Partial<InspectionInput>) => setV((old) => ({ ...old, ...c }));
  const photos = sitePhotos(project).filter(
    (x) => v.photos.includes(x.key) || (v.wallId ? x.wallId === v.wallId : x.roomId === v.roomId),
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (attempt(saveInspection(v))) setError(t('inspection.invalid'));
        else done();
      }}
    >
      <div className="diary-line">
        <Choice
          label={t('inspection.kind')}
          value={v.kind}
          options={INSPECTION_KINDS.map((k) => [k, t(`inspection.kinds.${k}`)])}
          onChange={(kind) => set({ kind })}
        />
        <Text label={t('inspection.name')} value={v.name} onChange={(name) => set({ name })} />
        <Text
          label={t('diary.date')}
          type="date"
          required
          value={v.date}
          onChange={(date) => set({ date })}
        />
        <NameField
          label={t('inspection.responsible')}
          value={v.responsible}
          onChange={(responsible) => set({ responsible })}
        />
        <Choice
          label={t('inspection.result')}
          value={v.result}
          options={(['pending', 'ok', 'defects'] as const).map((k) => [
            k,
            t(`inspection.results.${k}`),
          ])}
          onChange={(result) => set({ result })}
        />
        <PlaceFields
          value={v}
          onChange={({ floorId, roomId, wallId }) => set({ floorId, roomId, wallId })}
        />
      </div>
      <Rows<InspectionInput['defects'][number]>
        label={t('inspection.defects')}
        add={t('inspection.addDefect')}
        items={v.defects}
        blank={() => ({ text: '', responsible: '', fixedOn: '' })}
        onChange={(defects) => set({ defects })}
      >
        {(d, change) => (
          <>
            <Text
              required
              label={t('inspection.defect')}
              value={d.text}
              onChange={(text) => change({ text })}
            />
            <NameField
              label={t('inspection.fixer')}
              value={d.responsible}
              onChange={(responsible) => change({ responsible })}
            />
            <Text
              label={t('inspection.fixedOn')}
              type="date"
              value={d.fixedOn}
              onChange={(fixedOn) => change({ fixedOn })}
            />
          </>
        )}
      </Rows>
      <label>
        {t('inspection.note')}
        <textarea
          rows={3}
          maxLength={4000}
          value={v.note}
          onChange={(e) => set({ note: e.target.value })}
        />
      </label>
      <fieldset>
        <legend>{t('inspection.photos')}</legend>
        {photos.length ? (
          <div className="diary-gallery">
            {photos.map((x) => (
              <div key={x.key}>
                <DiaryPhoto bytes={assets[x.key]} />
                <Check
                  label={photoText(project, x, t)}
                  checked={v.photos.includes(x.key)}
                  onChange={(on) =>
                    set({
                      photos: on ? [...v.photos, x.key] : v.photos.filter((k) => k !== x.key),
                      entryId: on ? (v.entryId ?? x.entry.id) : v.entryId,
                    })
                  }
                />
              </div>
            ))}
          </div>
        ) : (
          t('inspection.noPhotos')
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="diary-save">
        <button type="submit" className="primary">
          {t('inspection.save')}
        </button>
        <button type="button" onClick={done}>
          {t('inspection.back')}
        </button>
      </div>
    </form>
  );
}
