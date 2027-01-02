import { type ViewImage, type VisualView, saveVisualView } from '@ed/core';
import { FILM_CHANNELS, absoluteTime, filmKey, keyOf, previewFilm, projectSun } from '@ed/geometry';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { type ImageJob, sameScene, startImage } from '../compute/image-job';
import { safe } from '../export/panel-drawing';
import { type FinishedImage, type ImageView, imageSettings } from '../export/quality-image';
import { downloadBytes } from '../file';
import { useProjectStore } from '../store';
import { Window } from '../ui/window';
import { HandoverButton } from './HandoverButton';
import { QuantityField } from '../ui/number-field';
import { SelectField } from './fields';
import { useVisualState } from './visual-state';

const SIZES = ['960x540', '1280x720', '1920x1080', '3840x2160', '1080x1920', '540x960'] as const;
const SAMPLES = [8, 16, 32, 64, 128, 256];
const CURRENT = 'current';
type State =
  | { kind: 'idle' }
  | { kind: 'running'; done: number; total: number; since: number }
  | { kind: 'done'; image: FinishedImage; url: string }
  | { kind: 'cancelled' }
  | { kind: 'outdated' }
  | { kind: 'error'; message: string };

/** Slabé zařízení začne menším obrazem, aby se ho dočkalo. */
const weak = () => {
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  return (navigator.hardwareConcurrency || 4) <= 2 || memory < 4;
};

/** Domů ve 3D → Kvalitní obrázek: snímek spočítaný po paprscích, celý na tomto zařízení. */
export function QualityImageDialog({
  current,
  onClose,
}: {
  /** Kamera, kterou je vidět 3D pohled. */
  current: (ImageView & { kind: VisualView['kind'] }) | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { project: p, assets, dispatch } = useProjectStore();
  const { catalog } = useCatalog();
  const utcMs = useVisualState((s) => s.utcMs);
  const views = p.visual?.views ?? [];
  const fresh = (): ViewImage =>
    imageSettings(weak() ? 'draft' : 'fullHd', new Date(utcMs).toISOString());
  const [chosen, setChosen] = useState(current ? CURRENT : (views[0]?.id ?? CURRENT));
  const saved = views.find((v) => v.id === chosen) ?? null;
  const view: ImageView | null = saved ?? current;
  const [image, setImage] = useState<ViewImage>(() => saved?.image ?? fresh());
  const [state, setState] = useState<State>({ kind: 'idle' });
  const job = useRef<ImageJob | null>(null);
  const source = useRef(p);
  const canvas = useRef<HTMLCanvasElement>(null);
  const running = state.kind === 'running';
  const change = (next: Partial<ViewImage>) => setImage({ ...image, ...next });
  const sun = projectSun(p, Date.parse(image.at));
  const clock = (next: { date?: string; time?: string }) => {
    const r = absoluteTime({ ...sun.local, ...next }, sun.setup.timeZone);
    if (r) change({ at: new Date(r.utcMs).toISOString() });
  };

  useEffect(() => () => job.current?.cancel(), []);
  // změna domu během výpočtu obraz zahodí, nikdy se v něm nepotkají dvě podoby
  useEffect(() => {
    if (!job.current || sameScene(source.current, p)) return;
    job.current.cancel();
    job.current = null;
    setState({ kind: 'outdated' });
  }, [p]);
  const url = state.kind === 'done' ? state.url : null;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const run = () => {
    if (!view) return;
    const name = saved?.name ?? t('qualityImage.current');
    if (saved && JSON.stringify(saved.image) !== JSON.stringify(image))
      dispatch(saveVisualView({ ...saved, image }));
    source.current = useProjectStore.getState().project;
    const since = performance.now();
    let shown = 0;
    let told = 0;
    setState({ kind: 'running', done: 0, total: 0, since });
    const mine = startImage(
      { project: source.current, name, view, image, items: catalog.items, assets },
      {
        tile: (film) => {
          // náhled stačí jednou za chvíli, kreslení každé dlaždice by zdrželo výpočet
          const now = performance.now();
          if (now - shown < (shown ? 1000 : 200)) return;
          shown = now;
          const c = canvas.current;
          if (!c) return;
          const key = image.ev === null ? filmKey(film) : keyOf(image.ev);
          const { width, height, data } = previewFilm(film, key, 960);
          c.width = width;
          c.height = height;
          c.getContext('2d')!.putImageData(new ImageData(data, width, height), 0, 0);
        },
        progress: (done, total) => {
          if (performance.now() - told > 250 || done === total) {
            told = performance.now();
            setState({ kind: 'running', done, total, since });
          }
        },
      },
    );
    job.current = mine;
    mine.result.then(
      (r) => {
        if (job.current !== mine) return;
        job.current = null;
        if (!r) return;
        const blob = new Blob([r.png as Uint8Array<ArrayBuffer>], { type: 'image/png' });
        setState({ kind: 'done', image: r, url: URL.createObjectURL(blob) });
      },
      (e: unknown) => {
        if (job.current !== mine) return;
        job.current = null;
        setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
      },
    );
  };
  const stop = () => {
    job.current?.cancel();
    job.current = null;
    setState({ kind: 'cancelled' });
  };
  const passes = running && state.total ? (state.done / state.total) * image.samples : 0;
  const left =
    running && state.done > 30
      ? ((performance.now() - state.since) / 1000) * (state.total / state.done - 1)
      : null;
  const wait = (s: number) =>
    s < 90
      ? t('qualityImage.seconds', { n: Math.max(1, Math.round(s)) })
      : t('qualityImage.minutes', { n: Math.round(s / 60) });
  const meta = state.kind === 'done' ? state.image.meta : null;
  const megabytes = Math.round((image.width * image.height * FILM_CHANNELS * 4) / 2 ** 20);

  return (
    <Window
      className="services quality-image"
      label={t('qualityImage.title')}
      kind="live"
      onClose={onClose}
    >
      <p className="hint">{t('qualityImage.hint')}</p>
      <fieldset disabled={running} className="quality-image-fields">
        <SelectField
          label={t('qualityImage.view')}
          testId="image-view"
          value={chosen}
          options={[
            ...(current ? [[CURRENT, t('qualityImage.current')] as [string, string]] : []),
            ...views.map((v) => [v.id, v.name] as [string, string]),
          ]}
          onChange={(id) => {
            setChosen(id);
            const next = views.find((v) => v.id === id)?.image;
            if (next) setImage(next);
          }}
        />
        <label>
          {t('visual.sun.date')}{' '}
          <input
            type="date"
            data-testid="image-date"
            value={sun.local.date}
            onChange={(e) => e.target.value && clock({ date: e.target.value })}
          />
        </label>
        <label>
          {t('visual.sun.time')}{' '}
          <input
            type="time"
            data-testid="image-time"
            value={sun.local.time}
            onChange={(e) => e.target.value && clock({ time: e.target.value })}
          />
        </label>
        <SelectField
          label={t('visual.shot.size')}
          testId="image-size"
          value={`${image.width}x${image.height}`}
          options={[...new Set<string>([...SIZES, `${image.width}x${image.height}`])].map((s) => [
            s,
            s.replace('x', ' × '),
          ])}
          onChange={(s) => {
            const [width, height] = s.split('x').map(Number) as [number, number];
            change({ width, height });
          }}
        />
        <SelectField
          label={t('qualityImage.samples')}
          testId="image-samples"
          value={String(image.samples)}
          options={[...new Set([...SAMPLES, image.samples])]
            .sort((a, b) => a - b)
            .map((n) => [String(n), t('qualityImage.sample', { n })])}
          onChange={(v) => change({ samples: Number(v) })}
        />
        <SelectField
          label={t('qualityImage.bounces')}
          testId="image-bounces"
          value={String(image.bounces)}
          options={[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => [String(n), String(n)])}
          onChange={(v) => change({ bounces: Number(v) })}
        />
        <QuantityField
          label={t('qualityImage.ev')}
          testId="image-ev"
          value={image.ev}
          min={-8}
          max={20}
          onCommit={(ev) => change({ ev })}
        />
        {(['denoise', 'lights'] as const).map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              data-testid={'image-' + k}
              checked={image[k]}
              onChange={() => change({ [k]: !image[k] })}
            />{' '}
            {t('qualityImage.' + k)}
          </label>
        ))}
      </fieldset>
      {image.width * image.height > 4_000_000 && (
        <p className="hint">{t('qualityImage.large', { mb: megabytes })}</p>
      )}
      <div className="row">
        {running ? (
          <>
            <span role="status" data-testid="image-progress">
              {t('qualityImage.running', { done: Math.floor(passes), total: image.samples })}
              {left !== null && ' ' + t('qualityImage.left', { time: wait(left) })}
            </span>
            <button
              data-testid="image-finish"
              disabled={passes < 1.5}
              onClick={() => job.current?.finish()}
            >
              {t('qualityImage.finish')}
            </button>
            <button data-testid="image-cancel" onClick={stop}>
              {t('drawingSet.cancel')}
            </button>
          </>
        ) : (
          <button
            className="primary"
            data-testid="image-run"
            disabled={!view || !p.floorOrder.length}
            onClick={run}
          >
            {t('qualityImage.run')}
          </button>
        )}
        {state.kind === 'done' && (
          <button
            data-testid="image-save"
            onClick={() =>
              downloadBytes(
                state.image.png,
                safe(`${p.name}-${state.image.meta.pohled}-${state.image.meta.revize}`) + '.png',
                'image/png',
              )
            }
          >
            {t('visual.shot.save')}
          </button>
        )}
        <HandoverButton />
      </div>
      {left !== null && left > 600 && <p role="status">{t('qualityImage.slow')}</p>}
      {state.kind === 'error' && (
        <p role="alert">
          {state.message === 'memory'
            ? t('qualityImage.memory')
            : t('qualityImage.failed', { message: state.message })}
        </p>
      )}
      {(state.kind === 'cancelled' || state.kind === 'outdated') && (
        <p role="status" data-testid="image-state">
          {t('qualityImage.' + state.kind)}
        </p>
      )}
      <canvas ref={canvas} hidden={!running} aria-label={t('qualityImage.title')} />
      {state.kind === 'done' && meta && (
        <>
          <img src={state.url} alt={meta.pohled} data-testid="image-result" />
          <details data-testid="image-meta">
            <summary>{t('qualityImage.about')}</summary>
            <ul>
              <li>{t('qualityImage.meta.revision', { v: meta.revize })}</li>
              <li>
                {t('qualityImage.meta.time', {
                  v: meta.mistniCas,
                  sun: meta.slunceNadObzoremDeg.toLocaleString('cs-CZ'),
                })}
              </li>
              <li>
                {t('qualityImage.meta.quality', {
                  w: meta.sirka,
                  h: meta.vyska,
                  n: meta.paprskuNaBod.toLocaleString('cs-CZ'),
                  b: meta.odrazy,
                })}
              </li>
              <li>{t('qualityImage.meta.ev', { v: meta.expoziceEV.toLocaleString('cs-CZ') })}</li>
              <li>
                {t('qualityImage.meta.lumens', { v: meta.svitidlaLm.toLocaleString('cs-CZ') })}
              </li>
            </ul>
            <h4>{t('qualityImage.differences')}</h4>
            <ul>
              {meta.odlisnosti.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </details>
        </>
      )}
    </Window>
  );
}
