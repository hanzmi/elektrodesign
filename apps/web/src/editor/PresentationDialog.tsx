import {
  DEFAULT_PRESENTATION,
  PRESENTATION_MAX_S,
  PRESENTATION_SCENES,
  type Presentation,
  type PresentationScene,
  presentationFrames,
  presentationSize,
  savePresentation,
} from '@ed/core';
import { absoluteTime, projectSun } from '@ed/geometry';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { type ClipInfo, type ClipJob, openClip } from '../compute/clip-job';
import { sameScene } from '../compute/image-job';
import type { ClipReply } from '../compute/presentation.worker';
import { safe } from '../export/panel-drawing';
import { downloadBytes } from '../file';
import { useProjectStore } from '../store';
import { QuantityField } from '../ui/number-field';
import { Window } from '../ui/window';
import { SelectField } from './fields';

type Work =
  | { kind: 'preparing'; share: number }
  | { kind: 'ready' }
  | { kind: 'exporting'; done: number; total: number; since: number }
  | { kind: 'saved'; url: string | null; name: string }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string };
const clock = (s: number) =>
  `${Math.floor(s / 60)}:${(s % 60).toLocaleString('cs-CZ', { minimumIntegerDigits: 2, maximumFractionDigits: 1 })}`;

/** Domů ve 3D → Prezentace: klip od půdorysu po rozsvícený dům. Počítá se celý na tomto zařízení. */
export function PresentationDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { project: p, assets, dispatch } = useProjectStore();
  const { catalog } = useCatalog();
  const o = p.visual?.presentation ?? DEFAULT_PRESENTATION;
  const [work, setWork] = useState<Work>({ kind: 'preparing', share: 0 });
  const [info, setInfo] = useState<ClipInfo | null>(null);
  const [at, setAt] = useState(0);
  const [playing, play] = useState(false);
  /** Podoba domu, nad kterou klip běží. */
  const [source, setSource] = useState(p);
  const job = useRef<ClipJob | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const settings = JSON.stringify(o);
  const used = useRef('');
  const wanted = useRef(0);
  const busy = work.kind === 'exporting';
  const stale = !sameScene(source, p);
  const { total } = presentationFrames(o);
  const size = presentationSize(o);

  const reply = (mine: () => boolean) => (r: ClipReply) => {
    if (!mine()) return;
    if (r.kind === 'preparing') setWork({ kind: 'preparing', share: r.share });
    else if (r.kind === 'ready') {
      setInfo(r);
      setWork({ kind: 'ready' });
      const index = Math.min(wanted.current, r.total - 1);
      setAt(index);
      job.current?.frame(index);
    } else if (r.kind === 'frame') {
      const c = canvas.current;
      if (c) {
        Object.assign(c, { width: r.image.width, height: r.image.height });
        c.dataset['index'] = String(r.index);
        c.getContext('bitmaprenderer')?.transferFromImageBitmap(r.image);
      }
      r.image.close();
    } else if (r.kind === 'progress')
      setWork((w) => (w.kind === 'exporting' ? { ...w, done: r.done, total: r.total } : w));
    else if (r.kind === 'file')
      void r.blob.arrayBuffer().then((data) => {
        if (!mine()) return;
        const name = safe(`${o.anonymous ? '' : p.name + '-'}${r.name}`);
        downloadBytes(new Uint8Array(data), name, r.blob.type);
        if (r.last)
          setWork({
            kind: 'saved',
            url: r.blob.type === 'video/mp4' ? URL.createObjectURL(r.blob) : null,
            name,
          });
      });
    else {
      job.current?.close();
      job.current = null;
      setWork({ kind: 'error', message: r.message });
    }
  };
  const start = () => {
    job.current?.close();
    used.current = settings;
    setSource(p);
    setInfo(null);
    setWork({ kind: 'preparing', share: 0 });
    const mine: ClipJob = openClip(
      { project: p, presentation: o, assets, items: catalog.items },
      reply(() => job.current === mine),
    );
    job.current = mine;
  };
  const begin = useRef(start);
  useEffect(() => {
    begin.current = start;
  });
  useEffect(() => {
    begin.current();
    return () => {
      job.current?.close();
      job.current = null;
    };
  }, []);
  // jiné scény stejného domu nemusí znovu připravovat plochy
  useEffect(() => {
    if (used.current === settings || !job.current) return;
    const timer = setTimeout(() => {
      used.current = settings;
      job.current?.retime(JSON.parse(settings) as Presentation);
    }, 300);
    return () => clearTimeout(timer);
  }, [settings]);
  const url = work.kind === 'saved' ? work.url : null;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const show = (index: number) => {
    wanted.current = index;
    setAt(index);
    job.current?.frame(index);
  };
  // přehrávání drží skutečný čas a na pomalém zařízení snímky vynechává
  useEffect(() => {
    if (!playing) return;
    const [from, since] = [wanted.current, performance.now()];
    let id = requestAnimationFrame(function step() {
      const index = Math.min(
        total - 1,
        from + Math.floor(((performance.now() - since) / 1000) * o.fps),
      );
      show(index);
      if (index >= total - 1) play(false);
      else id = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(id);
  }, [playing, total, o.fps]);

  const change = (v: Partial<Presentation>) => {
    play(false);
    dispatch(savePresentation({ presentation: { ...o, ...v } }));
  };
  const scenes = (next: Presentation['scenes']) => change({ scenes: next });
  const edit = (i: number, v: Partial<Presentation['scenes'][number]>) =>
    scenes(o.scenes.map((s, k) => (k === i ? { ...s, ...v } : s)));
  const swap = (i: number, j: number) => {
    const next = [...o.scenes];
    [next[i], next[j]] = [next[j]!, next[i]!];
    scenes(next);
  };
  const seconds = o.scenes.reduce((n, s) => n + s.seconds, 0);
  const sun = projectSun(
    p,
    o.at ? Date.parse(o.at) : Date.UTC(new Date().getUTCFullYear(), 5, 21, 13),
  );
  const moment = (v: { date?: string; time?: string }) => {
    const r = absoluteTime({ ...sun.local, ...v }, sun.setup.timeZone);
    if (r) change({ at: new Date(r.utcMs).toISOString() });
  };
  const run = (as: 'video' | 'frames') => {
    play(false);
    setWork({ kind: 'exporting', done: 0, total, since: performance.now() });
    job.current?.export(as);
  };
  const left =
    busy && work.done > 20
      ? ((performance.now() - work.since) / 1000) * (work.total / work.done - 1)
      : null;
  const ready = !!info && work.kind !== 'preparing' && !busy && !!job.current;
  const starts = presentationFrames(o).starts;
  return (
    <Window
      className="services presentation"
      label={t('presentation.title')}
      kind="live"
      busy={busy}
      onClose={onClose}
    >
      <p className="hint">{t('presentation.hint')}</p>
      {stale && (
        <p role="status" data-testid="clip-stale">
          {t('presentation.stale', { revision: info?.revision ?? '' })}{' '}
          <button disabled={busy} onClick={start}>
            {t('presentation.again')}
          </button>
        </p>
      )}
      <canvas
        ref={canvas}
        data-testid="clip-preview"
        aria-label={t('presentation.preview')}
        style={{ aspectRatio: `${size.width} / ${size.height}` }}
      />
      <div className="clip-bar" role="group" aria-label={t('presentation.timeline')}>
        {o.scenes.map((s, i) => (
          <button
            key={s.id}
            style={{ flexGrow: s.seconds }}
            aria-pressed={at >= starts[i]! && at < (starts[i + 1] ?? total)}
            disabled={!ready}
            onClick={() => {
              play(false);
              show(starts[i]!);
            }}
          >
            {t(`presentation.scene.${s.kind}`)}
          </button>
        ))}
      </div>
      <input
        type="range"
        data-testid="clip-time"
        aria-label={t('presentation.time')}
        aria-valuetext={clock(at / o.fps)}
        min={0}
        max={total - 1}
        value={Math.min(at, total - 1)}
        disabled={!ready}
        onChange={(e) => {
          play(false);
          show(Number(e.target.value));
        }}
      />
      <div className="row">
        <button
          data-testid="clip-play"
          disabled={!ready}
          aria-pressed={playing}
          onClick={() => {
            if (!playing && at >= total - 1) show(0);
            play(!playing);
          }}
        >
          {t(playing ? 'presentation.stop' : 'presentation.play')}
        </button>
        <span data-testid="clip-length">
          {t('presentation.length', {
            ...{ at: clock(at / o.fps), seconds: clock(seconds), frames: total },
          })}
        </span>
      </div>
      <fieldset disabled={busy} className="quality-image-fields">
        <SelectField
          label={t('presentation.format')}
          testId="clip-format"
          value={o.format}
          options={[
            ['16:9', t('presentation.wide')],
            ['9:16', t('presentation.tall')],
          ]}
          onChange={(v) => change({ format: v as Presentation['format'] })}
        />
        <SelectField
          label={t('presentation.size')}
          testId="clip-size"
          value={String(o.size)}
          options={([720, 1080] as const).map((v) => {
            const s = presentationSize({ format: o.format, size: v });
            return [String(v), `${s.width} × ${s.height}`];
          })}
          onChange={(v) => change({ size: Number(v) as Presentation['size'] })}
        />
        <SelectField
          label={t('presentation.fps')}
          testId="clip-fps"
          value={String(o.fps)}
          options={['24', '25', '30'].map((v) => [v, v])}
          onChange={(v) => change({ fps: Number(v) as Presentation['fps'] })}
        />
        <label>
          {t('visual.sun.date')}{' '}
          <input
            type="date"
            value={sun.local.date}
            onChange={(e) => e.target.value && moment({ date: e.target.value })}
          />
        </label>
        <label>
          {t('visual.sun.time')}{' '}
          <input
            type="time"
            value={sun.local.time}
            onChange={(e) => e.target.value && moment({ time: e.target.value })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="clip-anonymous"
            checked={o.anonymous}
            onChange={() => change({ anonymous: !o.anonymous })}
          />{' '}
          {t('presentation.anonymous')}
        </label>
      </fieldset>
      <fieldset disabled={busy} className="clip-scenes">
        <legend>{t('presentation.scenes')}</legend>
        <ol>
          {o.scenes.map((s, i) => (
            <li key={s.id} data-testid={`clip-scene-${i}`}>
              <SelectField
                label={t('presentation.what')}
                value={s.kind}
                options={PRESENTATION_SCENES.map((k) => [k, t(`presentation.scene.${k}`)])}
                onChange={(v) => edit(i, { kind: v as PresentationScene })}
              />
              <QuantityField
                label={t('presentation.seconds')}
                value={s.seconds}
                min={1}
                max={60}
                onCommit={(v) => v && edit(i, { seconds: v })}
              />
              <label>
                {t('presentation.caption')}{' '}
                <input
                  key={s.title}
                  defaultValue={s.title}
                  maxLength={80}
                  onBlur={(e) =>
                    e.target.value.trim() !== s.title && edit(i, { title: e.target.value.trim() })
                  }
                />
              </label>
              <span className="row">
                <button disabled={!i} onClick={() => swap(i, i - 1)}>
                  {t('visual.build.up')}
                </button>
                <button disabled={i === o.scenes.length - 1} onClick={() => swap(i, i + 1)}>
                  {t('visual.build.down')}
                </button>
                <button
                  disabled={o.scenes.length === 1}
                  onClick={() => scenes(o.scenes.filter((_, k) => k !== i))}
                >
                  {t('presentation.remove')}
                </button>
              </span>
            </li>
          ))}
        </ol>
        <div className="row">
          <button
            data-testid="clip-add"
            disabled={o.scenes.length >= 20 || seconds + 6 > PRESENTATION_MAX_S}
            onClick={() =>
              scenes([
                ...o.scenes,
                {
                  ...{ id: crypto.randomUUID(), kind: 'walk', seconds: 6 },
                  title: t('presentation.scene.walk'),
                },
              ])
            }
          >
            {t('presentation.add')}
          </button>
          <button
            disabled={!p.visual?.presentation}
            onClick={() => {
              play(false);
              dispatch(savePresentation({ presentation: null }));
            }}
          >
            {t('presentation.reset')}
          </button>
        </div>
      </fieldset>
      <div className="row">
        {busy ? (
          <>
            <span role="status" data-testid="clip-progress">
              {t('presentation.exporting', { done: work.done, total: work.total })}
              {left !== null &&
                ' ' +
                  t('qualityImage.left', {
                    time: t('qualityImage.minutes', { n: Math.ceil(left / 60) }),
                  })}
            </span>
            <button
              data-testid="clip-cancel"
              onClick={() => {
                start();
                setWork({ kind: 'cancelled' });
              }}
            >
              {t('presentation.cancel')}
            </button>
          </>
        ) : (
          <>
            <button
              className="primary"
              data-testid="clip-video"
              disabled={!ready || !info?.codec}
              onClick={() => run('video')}
            >
              {t('presentation.video')}
            </button>
            <button data-testid="clip-frames" disabled={!ready} onClick={() => run('frames')}>
              {t('presentation.frames')}
            </button>
          </>
        )}
      </div>
      {info && !info.codec && <p className="hint warn">{t('presentation.noCodec')}</p>}
      {info?.codec && (
        <p className="hint" data-testid="clip-info" data-codec={info.codec}>
          {t('presentation.info', {
            codec: info.codec.startsWith('avc1') ? 'H.264' : 'VP9',
            revision: info.revision,
          })}
        </p>
      )}
      {work.kind === 'preparing' && (
        <p role="status">{t('presentation.preparing', { pct: Math.round(work.share * 100) })}</p>
      )}
      {work.kind === 'cancelled' && (
        <p role="status" data-testid="clip-cancelled">
          {t('presentation.cancelled')}
        </p>
      )}
      {work.kind === 'error' && (
        <p role="alert">
          {work.message === 'empty'
            ? t('presentation.empty')
            : t('presentation.failed', { message: work.message })}{' '}
          <button onClick={start}>{t('presentation.again')}</button>
        </p>
      )}
      {work.kind === 'saved' && (
        <>
          <p role="status" data-testid="clip-saved">
            {t('presentation.saved', { name: work.name })}
          </p>
          {work.url && <video src={work.url} controls muted data-testid="clip-result" />}
        </>
      )}
    </Window>
  );
}
