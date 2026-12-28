import type { Project } from '@ed/core';
import { type ProjectDiff, compareProjects } from '@ed/io';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DamagedBackup, deleteBackup, exportBackup, listBackups, readBackup } from './backups';
import type { BackupMeta } from './db';
import { downloadBytes, projectFileName } from './file';
import { Action } from './ui/controls';

const when = (iso: string) =>
  new Date(iso).toLocaleString('cs-CZ', { dateStyle: 'medium', timeStyle: 'short' });

interface Check {
  key: string;
  /** null = záloha jiné stavby, rozdíl by nic neřekl. */
  diff: ProjectDiff[] | null;
  missing: number;
}

/** Přehled záloh všech staveb v prohlížeči; obnova nejdřív ukáže rozdíl proti otevřené stavbě. */
export function BackupList({
  current,
  busy,
  create,
  restore,
}: {
  current: Project;
  busy: boolean;
  create: () => Promise<void>;
  restore: (key: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<BackupMeta[]>();
  const [check, setCheck] = useState<Check | null>(null);
  const [note, setNote] = useState<{ error: boolean; text: string } | null>(null);
  const [working, setWorking] = useState(false);
  const load = useCallback(
    () =>
      listBackups().then(setRows, () => {
        setRows([]);
        setNote({ error: true, text: t('backup.listFailed') });
      }),
    [t],
  );
  useEffect(() => void load(), [load]);

  const act = async (failed: string, run: () => Promise<void>) => {
    setWorking(true);
    setNote(null);
    try {
      await run();
    } catch (e) {
      setNote({ error: true, text: t(e instanceof DamagedBackup ? 'backup.damaged' : failed) });
    } finally {
      setWorking(false);
    }
  };
  const disabled = busy || working;
  const groups = [...new Set([current.id as string, ...(rows ?? []).map((r) => r.projectId)])]
    .map((id) => ({ id, rows: (rows ?? []).filter((r) => r.projectId === id) }))
    .filter((g) => g.rows.length);

  return (
    <section data-testid="backups">
      <p>{t('backup.about')}</p>
      <button
        type="button"
        className="create primary"
        disabled={disabled}
        onClick={() =>
          void act('backup.createFailed', async () => {
            await create();
            await load();
            setNote({ error: false, text: t('backup.created') });
          })
        }
      >
        {t('backup.create')}
      </button>
      {note && <p role={note.error ? 'alert' : 'status'}>{note.text}</p>}
      {!rows && <p>{t('backup.loading')}</p>}
      {rows && !groups.length && !note?.error && <p>{t('backup.empty')}</p>}
      {groups.map((group) => (
        <section key={group.id} className="backup-group">
          <h3>
            {(group.id === current.id ? current.name : group.rows[0]!.name) || t('backup.unnamed')}
            {group.id === current.id && <small> · {t('backup.current')}</small>}
          </h3>
          <ul>
            {group.rows.map((b) => (
              <li key={b.key} data-testid="backup" data-reason={b.reason}>
                <div className="backup-row">
                  <span>
                    <strong>{when(b.savedAt)}</strong> · {t('backup.reason.' + b.reason)}
                    <small>
                      {b.name || t('backup.unnamed')} · {t('backup.counts', b.counts)}
                    </small>
                  </span>
                  {b.reason !== 'unreadable' && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        void act('backup.restoreFailed', async () => {
                          setCheck(null);
                          const { project, missing } = await readBackup(b.key);
                          setCheck({
                            key: b.key,
                            diff:
                              project.id === current.id ? compareProjects(current, project) : null,
                            missing: missing.length,
                          });
                        })
                      }
                    >
                      {t('backup.restore')}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      void act('backup.exportFailed', async () => {
                        const { bytes, meta } = await exportBackup(b.key);
                        downloadBytes(
                          bytes,
                          projectFileName(meta.name + ' ' + meta.savedAt.slice(0, 10)),
                        );
                      })
                    }
                  >
                    {t('backup.export')}
                  </button>
                  <Action
                    kind="danger"
                    disabled={disabled}
                    onClick={() => {
                      if (!window.confirm(t('backup.deleteConfirm', { date: when(b.savedAt) })))
                        return;
                      void act('backup.deleteFailed', async () => {
                        await deleteBackup(b.key);
                        setCheck(null);
                        await load();
                      });
                    }}
                  >
                    {t('backup.delete')}
                  </Action>
                </div>
                {check?.key === b.key && (
                  <div
                    className="backup-check"
                    role="group"
                    aria-label={t('backup.check', { date: when(b.savedAt) })}
                  >
                    {check.diff === null ? (
                      <p>{t('backup.other')}</p>
                    ) : check.diff.length ? (
                      <>
                        <strong>{t('backup.compare')}</strong>
                        <ul>
                          {check.diff.map((d) => (
                            <li key={d.group}>
                              {t('backup.group.' + d.group)}: {t('backup.diff', { ...d })}
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      <p>{t('backup.same')}</p>
                    )}
                    {check.missing > 0 && (
                      <p role="alert">{t('backup.missingAssets', { count: check.missing })}</p>
                    )}
                    <button
                      type="button"
                      className="create primary"
                      disabled={disabled}
                      onClick={() => void act('backup.restoreFailed', () => restore(b.key))}
                    >
                      {t('backup.confirm')}
                    </button>{' '}
                    <button type="button" disabled={disabled} onClick={() => setCheck(null)}>
                      {t('backup.cancel')}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
