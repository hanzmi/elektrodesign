import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BuildingHomeRegular,
  FolderOpenRegular,
  AddRegular,
  ArrowRightRegular,
} from '@fluentui/react-icons';
import { BackupList } from './BackupList';
import { listProjects, projectCard, type ProjectCard } from './autosave';
import type { Project } from '@ed/core';

function Preview({ lines }: { lines: ProjectCard['lines'] }) {
  if (!lines.length) return <BuildingHomeRegular aria-hidden />;
  let x = Infinity,
    y = Infinity,
    r = -Infinity,
    b = -Infinity;
  for (const [a, c, d, e] of lines) {
    x = Math.min(x, a, d);
    y = Math.min(y, c, e);
    r = Math.max(r, a, d);
    b = Math.max(b, c, e);
  }
  const pad = Math.max(1, (r - x) * 0.1, (b - y) * 0.1);
  return (
    <svg aria-hidden viewBox={[x - pad, y - pad, r - x + 2 * pad, b - y + 2 * pad].join(' ')}>
      <path
        d={lines.map(([a, c, d, e]) => 'M' + a + ' ' + c + 'L' + d + ' ' + e).join(' ')}
        stroke="currentColor"
        fill="none"
        strokeLinecap="round"
        strokeWidth="3"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
const normalize = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('cs').trim();

export function ProjectLibrary({
  wizard,
  view,
  setView,
  backupNow,
  restoreBackup,
  current,
  close,
  create,
  open,
  importFile,
  busy,
  error,
}: {
  wizard: (name: string) => void;
  view: 'projects' | 'backups';
  setView: (view: 'projects' | 'backups') => void;
  backupNow: () => Promise<void>;
  restoreBackup: (key: string) => Promise<void>;
  current: Project;
  close: () => void;
  create: (name: string) => void;
  open: (key: string) => void;
  importFile: () => void;
  busy: boolean;
  error: string | null;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const [cards, setCards] = useState<ProjectCard[]>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    void listProjects()
      .then(setCards)
      .catch(() => setFailed(true));
    return () => dialog.close();
  }, []);
  const shown = [projectCard(current, '', ''), ...(cards ?? [])].filter((c) =>
    normalize(c.name).includes(normalize(query)),
  );
  return (
    <dialog
      className="buildings"
      ref={ref}
      aria-labelledby="buildings-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h2 id="buildings-title">{t(view === 'backups' ? 'backup.title' : 'buildings.title')}</h2>
        <button
          className="view-switch"
          disabled={busy}
          onClick={() => setView(view === 'backups' ? 'projects' : 'backups')}
        >
          {t(view === 'backups' ? 'buildings.title' : 'backup.title')}
        </button>
        <button disabled={busy} onClick={close}>
          {t('buildings.back')}
        </button>
      </header>
      {view === 'backups' ? (
        <BackupList current={current} busy={busy} create={backupNow} restore={restoreBackup} />
      ) : (
        <>
          <p>{t('buildings.local')}</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim() && !busy) create(name.trim());
            }}
          >
            <label>
              {t('buildings.new')}
              <input
                placeholder={t('buildings.example')}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <button className="create primary" disabled={busy || !name.trim()}>
              <AddRegular />
              {t('buildings.create')}
            </button>
            <button type="button" disabled={busy} onClick={() => wizard(name.trim())}>
              {t('setup.wizard')}
            </button>
            <button type="button" disabled={busy} onClick={importFile}>
              <FolderOpenRegular />
              {t('buildings.import')}
            </button>
          </form>
          {(error || failed) && <p role="alert">{error || t('buildings.failed')}</p>}
          <div className="buildings-toolbar">
            <h3>{t('buildings.list')}</h3>
            <input
              type="search"
              aria-label={t('buildings.search')}
              placeholder={t('buildings.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {!cards && !failed && <p>{t('buildings.loading')}</p>}
          {!shown.length && cards && <p>{t('buildings.empty')}</p>}
          <div className="building-grid">
            {shown.map((c) => (
              <button
                type="button"
                className="building"
                key={c.key}
                disabled={busy}
                onClick={() => (c.key ? open(c.key) : close())}
              >
                <span className="building-preview">
                  <Preview lines={c.lines} />
                </span>
                <small>
                  {c.key
                    ? t('buildings.last', {
                        date: new Date(c.savedAt).toLocaleString('cs-CZ', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        }),
                      })
                    : t('buildings.active')}
                </small>
                <strong>{c.name}</strong>
                <span>{t('buildings.stats', { floors: c.floors, devices: c.devices })}</span>
                <b>
                  {c.key ? t('buildings.open') : t('buildings.resume')} <ArrowRightRegular />
                </b>
              </button>
            ))}
          </div>
        </>
      )}
    </dialog>
  );
}
