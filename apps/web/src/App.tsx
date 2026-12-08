import { type Id, addFloor, renameProject } from '@ed/core';
import { EdcError, loadEdc, saveEdc } from '@ed/io';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadBytes, projectFileName } from './file';
import { newProject, useProjectStore } from './store';

export function App() {
  const { t } = useTranslation();
  const { project, canUndo, canRedo, dispatch, undo, redo, replace } = useProjectStore();
  const [nameDraft, setNameDraft] = useState(project.name);
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // První spuštění: přeložený výchozí název projektu.
  useEffect(() => {
    if (project.name === '') replace(newProject(t('project.defaultName')));
  }, [project.name, replace, t]);

  useEffect(() => setNameDraft(project.name), [project.name]);

  const run = (fn: () => void) => {
    try {
      setMessage(null);
      fn();
    } catch (e) {
      setMessage({ kind: 'error', text: t('error.command', { message: (e as Error).message }) });
    }
  };

  const commitName = () => {
    if (nameDraft.trim() !== project.name) run(() => dispatch(renameProject({ name: nameDraft })));
    else setNameDraft(project.name);
  };

  const onOpen = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const loaded = loadEdc(new Uint8Array(await file.arrayBuffer()));
      replace(loaded.project);
      setMessage(
        loaded.migratedFrom === null
          ? null
          : { kind: 'info', text: t('project.migrated', { from: loaded.migratedFrom }) },
      );
    } catch (e) {
      const code = e instanceof EdcError ? e.code : 'unknown';
      setMessage({ kind: 'error', text: t(`io.error.${code}`) });
    }
  };

  const floors = project.floorOrder.map((id: Id) => project.floors[id]!);

  return (
    <div className="app">
      <header className="toolbar">
        <strong>{t('app.title')}</strong>
        <button onClick={() => replace(newProject(t('project.defaultName')))}>
          {t('action.new')}
        </button>
        <button onClick={() => fileInput.current?.click()}>{t('action.open')}</button>
        <input
          ref={fileInput}
          type="file"
          accept=".edc"
          hidden
          data-testid="open-input"
          onChange={(e) => void onOpen(e)}
        />
        <button
          onClick={() => run(() => downloadBytes(saveEdc(project), projectFileName(project.name)))}
        >
          {t('action.save')}
        </button>
        <span className="sep" />
        <button onClick={undo} disabled={!canUndo}>
          {t('action.undo')}
        </button>
        <button onClick={redo} disabled={!canRedo}>
          {t('action.redo')}
        </button>
      </header>

      <main>
        <label>
          {t('project.name')}
          <input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => e.key === 'Enter' && commitName()}
          />
        </label>
        <p className="meta">
          {t('project.schemaVersion', { version: project.schemaVersion })} ·{' '}
          {t('project.rulesProfile', { profile: project.rulesProfile })} ·{' '}
          <span data-testid="floor-count">{t('project.floors', { count: floors.length })}</span>
        </p>

        <h2>{t('floor.list')}</h2>
        <ul data-testid="floors">
          {floors.map((f) => (
            <li key={f.id}>{f.name}</li>
          ))}
        </ul>
        <button
          onClick={() =>
            run(() =>
              dispatch(addFloor({ name: t('floor.defaultName', { n: floors.length + 1 }) })),
            )
          }
        >
          {t('action.addFloor')}
        </button>

        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
            {message.text}
          </p>
        )}
      </main>

      <footer>{t('app.legalNote')}</footer>
    </div>
  );
}
