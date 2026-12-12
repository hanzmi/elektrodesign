import type { Device } from '@ed/core';
import { socketRow } from '@ed/electrical';
import { placeDevice } from '@ed/geometry';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';

export function SocketRow({ source }: { source: Device }) {
  const { t } = useTranslation();
  const { project, batch } = useProjectStore();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState('2');
  const [spacing, setSpacing] = useState('1000');
  const [height, setHeight] = useState(String(source.heightMm ?? ''));
  const [reverse, setReverse] = useState(false);
  const [avoid, setAvoid] = useState(false);
  const [even, setEven] = useState(false);
  const [start, setStart] = useState('500');
  const [end, setEnd] = useState('500');
  const plan = useMemo(
    () =>
      open
        ? socketRow(project, source, {
            avoid,
            margins: even ? { start: parseFloat(start), end: parseFloat(end) } : undefined,
            count: Number(count),
            spacing: Number(spacing),
            height: Number(height),
            direction: reverse ? -1 : 1,
          })
        : null,
    [project, source, count, spacing, height, reverse, open, even, avoid, start, end],
  );
  useEffect(() => {
    if (!plan) return;
    useProjectStore.setState({ socketPreview: plan.slots });
    return () => useProjectStore.setState({ socketPreview: [] });
  }, [plan]);
  const valid = plan && !plan.error && plan.slots.every((s) => !s.issue);
  if (!open)
    return (
      <button
        className="room-trigger"
        onClick={() => {
          useProjectStore.getState().setConnectFor(null);
          setOpen(true);
        }}
      >
        {t('row.title')}
      </button>
    );
  return (
    <fieldset className="socket-row">
      <legend>{t('row.title')}</legend>
      <label>
        {t('row.count')}
        <input
          type="number"
          min="1"
          max="50"
          value={count}
          onChange={(ev) => setCount(ev.target.value)}
        />
      </label>
      <label>
        <input type="checkbox" checked={even} onChange={(ev) => setEven(ev.target.checked)} />
        {t('row.even')}
      </label>
      {even ? (
        <>
          <label>
            {t('row.start')}
            <input
              type="number"
              min="0"
              value={start}
              onChange={(ev) => setStart(ev.target.value)}
            />
          </label>
          <label>
            {t('row.end')}
            <input type="number" min="0" value={end} onChange={(ev) => setEnd(ev.target.value)} />
          </label>
          <small>{t('row.axis')}</small>
          <label>
            <input type="checkbox" checked={avoid} onChange={(ev) => setAvoid(ev.target.checked)} />
            {t('row.avoid')}
          </label>
        </>
      ) : (
        <label>
          {t('row.spacing')}
          <input
            type="number"
            min="200"
            value={spacing}
            onChange={(ev) => setSpacing(ev.target.value)}
          />
        </label>
      )}{' '}
      <label>
        {t('row.height')}
        <input type="number" min="1" value={height} onChange={(ev) => setHeight(ev.target.value)} />
      </label>
      {!even && (
        <label>
          <input
            type="checkbox"
            checked={reverse}
            onChange={(ev) => setReverse(ev.target.checked)}
          />
          {t('row.reverse')}
        </label>
      )}
      {plan?.error && <p role="alert">{t('row.error.' + plan.error)}</p>}
      {plan?.slots.map(
        (s, i) =>
          s.issue && (
            <p role="alert" key={i}>
              {i + 1}. {t('row.error.' + s.issue)}
            </p>
          ),
      )}
      {valid && (
        <p role="status">
          {plan.offsets
            ? t('row.adjusted', {
                positions: plan.offsets.map((x) => Number(x.toFixed(1))).join(' · '),
              })
            : even
              ? plan.slots.length === 1
                ? t('row.center')
                : t('row.pitch', {
                    pitch: Number(plan.pitch?.toFixed(1)),
                    count: plan.slots.length,
                  })
              : t('row.preview', {
                  count: plan.slots.length,
                  length: Number(count) * Number(spacing),
                })}
        </p>
      )}
      <small>{t('row.note')}</small>
      <button
        className="room-trigger"
        disabled={!valid}
        onClick={() => {
          if (!valid) return;
          batch(
            plan.slots.map((s) => placeDevice(s.payload)),
            t('row.title'),
          );
          if (!useProjectStore.getState().commandError) setOpen(false);
        }}
      >
        {t('row.insert')}
      </button>
      <button onClick={() => setOpen(false)}>{t('link.cancel')}</button>
    </fieldset>
  );
}
