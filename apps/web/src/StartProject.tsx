import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DocumentArrowUpRegular,
  DrawShapeRegular,
  BuildingHomeRegular,
  RectangleLandscapeRegular,
} from '@fluentui/react-icons';
import type { Project } from '@ed/core';
import { starterLayout } from '@ed/geometry';
import { newProject, userCtx } from './store';

const starts = {
  room: RectangleLandscapeRegular,
  example: BuildingHomeRegular,
  import: DocumentArrowUpRegular,
  draw: DrawShapeRegular,
};
type Start = keyof typeof starts;

export function StartProject({
  close,
  busy,
  error,
  start,
  initialName,
}: {
  initialName: string;
  close: () => void;
  busy: boolean;
  error: string | null;
  start: (project: Project, mode: Start, simple: boolean) => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Start>('room');
  const [name, setName] = useState(initialName);
  const [simple, setSimple] = useState(true);
  const [failed, setFailed] = useState(false);
  const [width, setWidth] = useState('4000'),
    [height, setHeight] = useState('3000');
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const submit = () => {
    if (!name.trim() || busy) return;
    try {
      let p = newProject(name.trim(), t('floor.defaultName', { n: 1 }));
      if (mode === 'room')
        p = starterLayout(p, userCtx, {
          kind: mode,
          width: Number(width),
          height: Number(height),
          name: t('setup.roomName'),
        });
      if (mode === 'example')
        p = starterLayout(p, userCtx, {
          kind: mode,
          names: [t('setup.living'), t('setup.bedroom')],
        });
      start(p, mode, simple);
    } catch {
      setFailed(true);
    }
  };
  return (
    <dialog
      className="buildings setup"
      ref={ref}
      aria-labelledby="setup-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h2 id="setup-title">{t('setup.title')}</h2>
        <button disabled={busy} onClick={close}>
          {t('setup.cancel')}
        </button>
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label>
          {t('buildings.new')}
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('buildings.example')}
          />
        </label>
        <fieldset>
          <legend>{t('setup.choose')}</legend>
          <div className="setup-options">
            {(Object.keys(starts) as Start[]).map((k) => {
              const Icon = starts[k];
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={mode === k}
                  onClick={() => {
                    setMode(k);
                    setFailed(false);
                  }}
                >
                  <Icon />
                  <span>
                    {t('setup.' + k)}
                    <small>{t('setup.' + k + 'Hint')}</small>
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>
        {mode === 'room' && (
          <div className="setup-size">
            <label>
              {t('setup.width')}
              <input
                type="number"
                min={500}
                max={100000}
                required
                value={width}
                onChange={(e) => setWidth(e.target.value)}
              />
            </label>
            <label>
              {t('setup.height')}
              <input
                type="number"
                min={500}
                max={100000}
                required
                value={height}
                onChange={(e) => setHeight(e.target.value)}
              />
            </label>
            <strong>
              {((Number(width) * Number(height)) / 1e6).toLocaleString('cs-CZ', {
                maximumFractionDigits: 2,
              })}{' '}
              m²
            </strong>
          </div>
        )}
        <label className="setup-mode">
          <input type="checkbox" checked={simple} onChange={(e) => setSimple(e.target.checked)} />
          {t('setup.simple')}
        </label>
        {(error || failed) && <p role="alert">{error || t('setup.error')}</p>}
        <div className="setup-end">
          <small>{t('setup.note')}</small>
          <button className="primary create" disabled={!name.trim() || busy}>
            {t('setup.go')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
