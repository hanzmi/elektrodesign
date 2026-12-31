import {
  BOARD_GROUPS,
  type BoardCard,
  type BoardColumn,
  type BoardGroup,
  type SiteStage,
  moveCard,
  setTaskDone,
  taskBoard,
} from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switcher } from '../ui/controls';
import { today } from './DiaryForm';
import { shortDay } from './siteText';
import './taskBoard.css';

/** Úkoly všech etap jako karty ve sloupcích. Přesun karty změní to, co sloupec znamená. */
export function TaskBoard({
  stages,
  onOpen,
  onSave,
}: {
  stages: readonly SiteStage[];
  onOpen: (stageId: string, taskId: string) => void;
  onSave: (stages: SiteStage[]) => void;
}) {
  const { t } = useTranslation();
  const [by, setBy] = useState<BoardGroup>('state');
  const [over, setOver] = useState<string | null>(null);
  const columns = taskBoard(stages, by, today());
  const name = (key: string) =>
    by === 'state'
      ? t(`board.state.${key}`)
      : by === 'stage'
        ? (stages.find((s) => s.id === key)?.name ?? '')
        : by === 'who'
          ? key || t('board.nobody')
          : key
            ? t(`task.priorities.${key}`)
            : t('task.noPriority');
  const move = (taskId: string, key: string) => {
    const next = moveCard(stages, by, taskId, key);
    if (next) onSave(next);
  };
  if (!columns.some((c) => c.cards.length)) return <p>{t('board.empty')}</p>;
  return (
    <section aria-label={t('board.title')}>
      <div className="diary-bar board-group">
        <Switcher
          label={t('board.group')}
          value={by}
          options={BOARD_GROUPS.map((k) => [k, t(`board.groups.${k}`)] as const)}
          onChange={setBy}
        />
      </div>
      <div className="board" tabIndex={0} role="group" aria-label={t('board.columns')}>
        {columns.map((c) => (
          <section
            key={c.key}
            className="board-column"
            aria-label={name(c.key)}
            data-over={over === c.key || undefined}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(CARD)) return;
              e.preventDefault();
              setOver(c.key);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const taskId = e.dataTransfer.getData(CARD);
              if (taskId && !c.cards.some((x) => x.row.task.id === taskId)) move(taskId, c.key);
            }}
          >
            <h3>
              {name(c.key)} <small>{c.cards.length}</small>
            </h3>
            <ul>
              {c.cards.map((card) => (
                <Card
                  key={card.row.task.id}
                  card={card}
                  by={by}
                  column={c.key}
                  columns={columns}
                  name={name}
                  onOpen={() => onOpen(card.stage.id, card.row.task.id)}
                  onMove={(key) => move(card.row.task.id, key)}
                  onDone={(done) =>
                    onSave(
                      stages.map((s) =>
                        s === card.stage
                          ? { ...s, tasks: setTaskDone(s.tasks, card.row.task.id, done) }
                          : s,
                      ),
                    )
                  }
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <small>{t(by === 'stage' ? 'board.hintStage' : 'board.hint')}</small>
    </section>
  );
}
/** Typ přetahovaných dat: soubory a text z jiných oken sloupec nepřijme. */
const CARD = 'application/x-stavonaut-task';

function Card({
  card: { stage, row, parents, late, waits },
  by,
  column,
  columns,
  name,
  onOpen,
  onMove,
  onDone,
}: {
  card: BoardCard;
  by: BoardGroup;
  column: string;
  columns: readonly BoardColumn[];
  name: (key: string) => string;
  onOpen: () => void;
  onMove: (key: string) => void;
  onDone: (done: boolean) => void;
}) {
  const { t } = useTranslation();
  const x = row.task;
  const facts = [
    x.due && `${x.from && x.from !== x.due ? `${shortDay(x.from)} – ` : ''}${shortDay(x.due)}`,
    by !== 'who' && x.who,
    by !== 'priority' && x.priority && t(`task.priorities.${x.priority}`),
    !x.done && x.progress ? `${x.progress} %` : '',
  ].filter(Boolean);
  return (
    <li
      className="board-card"
      data-late={late || undefined}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(CARD, x.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
    >
      <small>{[...(by === 'stage' ? [] : [stage.name]), ...parents].join(' › ')}</small>
      <div>
        <input
          type="checkbox"
          aria-label={t('task.doneOf', { name: x.text })}
          checked={x.done}
          onChange={(e) => onDone(e.target.checked)}
        />
        <button
          type="button"
          className="board-name"
          data-done={x.done || undefined}
          onClick={onOpen}
        >
          {x.milestone && '◆ '}
          {x.text}
        </button>
      </div>
      {facts.length > 0 && <small>{facts.join(' · ')}</small>}
      {late && <small className="diary-missing">{t('overview.late')}</small>}
      {waits.length > 0 && (
        <small>{t('task.waits', { names: waits.map((w) => w.text).join(', ') })}</small>
      )}
      <select
        aria-label={t('board.move', { name: x.text })}
        value={column}
        onChange={(e) => onMove(e.target.value)}
      >
        {columns.map((c) => (
          <option key={c.key} value={c.key}>
            {name(c.key)}
          </option>
        ))}
      </select>
    </li>
  );
}
