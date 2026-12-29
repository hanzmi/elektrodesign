import { HistoryRegular } from '@fluentui/react-icons';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HistoryEntry } from '@ed/core';
import { historyName, historyParts } from './historyText';
import { useProjectStore } from './store';
import { Action, IconAction } from './ui/controls';
import { Window } from './ui/window';
import './ui/history.css';

/** Starší kroky se jen spočítají. */
const SHOWN = 200;
const PARTS = 5;

/** Historie projektu v záhlaví: co se změnilo a návrat k vybranému stavu (#152). */
export function HistoryButton({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconAction
        kind="quiet"
        label={t('history.open')}
        icon={<HistoryRegular />}
        disabled={disabled}
        data-testid="history-open"
        onClick={() => setOpen(true)}
      />
      {open && (
        <Window
          className="history-window"
          kind="view"
          label={t('history.title')}
          data-testid="history-window"
          onClose={() => setOpen(false)}
        >
          <Steps />
        </Window>
      )}
    </>
  );
}

function Steps() {
  const { t } = useTranslation();
  const history = useProjectStore((s) => s.history);
  useProjectStore((s) => s.project);
  const { past, future } = history;
  /** `n` = kolik kroků má být provedeno. */
  const goTo = (n: number) => {
    const s = useProjectStore.getState();
    while (history.past.length > n) s.undo();
    while (history.past.length < n && history.canRedo) s.redo();
  };
  const row = (e: HistoryEntry, n: number, undone: boolean) => {
    const parts = historyParts(e);
    return (
      <li key={n} data-undone={undone || undefined} data-testid="history-step">
        <div>
          <strong>{historyName(e)}</strong>
          {undone && <span className="ui-chip">{t('history.undone')}</span>}
          {parts.length > 0 && (
            <small>
              {parts.slice(0, PARTS).join(', ')}
              {parts.length > PARTS && ` ${t('history.more', { count: parts.length - PARTS })}`}
            </small>
          )}
        </div>
        <time dateTime={new Date(e.at).toISOString()}>
          {new Date(e.at).toLocaleTimeString('cs-CZ')}
        </time>
        {n === past.length ? (
          <span className="ui-chip strong">{t('history.current')}</span>
        ) : (
          <Action small onClick={() => goTo(n)} data-testid="history-go">
            {t(undone ? 'history.forwardTo' : 'history.backTo')}
          </Action>
        )}
      </li>
    );
  };
  const from = Math.max(0, past.length - SHOWN);
  return (
    <Fragment>
      <p className="ui-hint">{t('history.hint')}</p>
      {past.length + future.length === 0 ? (
        <p>{t('history.none')}</p>
      ) : (
        <ol className="history-steps">
          {future.slice(-SHOWN).map((e, i, list) => row(e, past.length + list.length - i, true))}
          {past
            .slice(from)
            .map((e, i) => row(e, from + i + 1, false))
            .reverse()}
          {from > 0 && <li>{t('history.more', { count: from })}</li>}
          <li data-testid="history-start">
            <div>
              <strong>{t('history.start')}</strong>
            </div>
            {past.length === 0 ? (
              <span className="ui-chip strong">{t('history.current')}</span>
            ) : (
              <Action small onClick={() => goTo(0)} data-testid="history-go">
                {t('history.backTo')}
              </Action>
            )}
          </li>
        </ol>
      )}
    </Fragment>
  );
}
