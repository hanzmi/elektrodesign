import {
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Overflow,
  OverflowItem,
  useIsOverflowItemVisible,
  useOverflowMenu,
} from '@fluentui/react-components';
import {
  ArrowDownRegular,
  ArrowUpRegular,
  MoreHorizontalRegular,
  PinOffRegular,
  PinRegular,
  SearchRegular,
} from '@fluentui/react-icons';
import { searchText, textMatcher } from '@ed/catalog';
import { type SearchObject, findObjects, markedParts, searchRank } from '@ed/electrical';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useModules, unitProfession } from './professions';
import { useCatalog } from './catalog';
import {
  type AppFunction,
  FUNCTIONS,
  availableFunction,
  functionById,
  functionRefusal,
  movePin,
  togglePin,
  usePins,
} from './functions';
import { openFound } from './navigate';
import { objectIndex } from './objectSearch';
import { modalOpen } from './shortcuts';
import { useProjectStore } from './store';
import { Action, IconAction, Notice } from './ui/controls';
import { Window } from './ui/window';
import './ui/search.css';

/** Tolik objektů se vypíše; víc už nejde přehlédnout očima. */
const SHOWN = 40;
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const SHORTCUT = MAC ? '⌘K' : 'Ctrl+K';
const isShortcut = (e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) =>
  e.key.toLowerCase() === 'k' && !e.altKey && (e.ctrlKey || e.metaKey);

/** Důvod, proč funkce teď nejde, jako věta. */
function useRefusal(simple: boolean) {
  const { t } = useTranslation();
  const floorId = useProjectStore((s) => s.floorId);
  return (x: AppFunction) => {
    const why = functionRefusal(x, { simple, floorId });
    return why ? t(why) : undefined;
  };
}

/** Tlačítko a zkratka rychlého hledání (#151). */
export function useQuickSearch({
  simple,
  disabled,
  planOnly,
}: {
  simple: boolean;
  disabled: boolean;
  /** Jen objekty ve výkresu, žádné funkce (režim na stavbě). */
  planOnly?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      // otevřené okno má přednost
      if (!isShortcut(e) || e.defaultPrevented || e.isComposing || disabled || modalOpen()) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [disabled]);
  return {
    trigger: (
      <button
        type="button"
        className="findings-toggle quick-search"
        data-testid="quick-search"
        disabled={disabled}
        aria-keyshortcuts="Control+K Meta+K"
        title={t('search.hint', { key: SHORTCUT })}
        onClick={() => setOpen(true)}
      >
        <SearchRegular aria-hidden />
        <span>{t('search.open')}</span>
        <kbd aria-hidden>{SHORTCUT}</kbd>
      </button>
    ),
    dialog: open && (
      <SearchWindow simple={simple} planOnly={planOnly} onClose={() => setOpen(false)} />
    ),
  };
}

interface SearchProps {
  simple: boolean;
  planOnly: boolean | undefined;
  onClose: () => void;
}
function SearchWindow({ simple, planOnly, onClose }: SearchProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  return (
    <Window
      className="quick-search-window"
      kind="view"
      label={t('search.title')}
      data-testid="quick-search-window"
      onEscape={() => {
        setEditing(false);
        return editing;
      }}
      onClose={onClose}
    >
      {editing ? (
        <PinEditor back={() => setEditing(false)} />
      ) : (
        <Results
          simple={simple}
          planOnly={planOnly}
          onClose={onClose}
          edit={() => setEditing(true)}
        />
      )}
    </Window>
  );
}

type Option =
  | { key: string; fn: AppFunction; object?: undefined }
  | { key: string; object: SearchObject; fn?: undefined };

const IN_PLAN = ['room', 'wall', 'device', 'unit'];
function Results(props: SearchProps & { edit: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const project = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const refusal = useRefusal(props.simple);
  const { pins } = usePins();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [gone, setGone] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const hidden = useModules((s) => s.disabled);
  const index = useMemo(
    () => objectIndex(project, (code) => byCode.get(code), t),
    [project, byCode, t],
  );
  const functions = useMemo(() => {
    if (props.planOnly) return [];
    const match = textMatcher(query);
    const q = searchText(query.trim());
    const text = (x: AppFunction) => [
      t(x.name),
      t(`search.area.${x.area}`),
      t(`search.words.${x.id}`),
    ];
    const rank = (x: AppFunction) => searchRank(searchText(t(x.name)), q);
    const found = FUNCTIONS.filter((x) => availableFunction(x, hidden) && match(text(x)));
    // bez dotazu přehled funkcí v pořadí oblastí
    return q ? found.sort((a, b) => rank(a) - rank(b)) : found;
  }, [query, t, hidden, props.planOnly]);
  const objects = useMemo(
    () =>
      findObjects(index, query).filter(({ kind, id, part }) => {
        if (props.planOnly && !IN_PLAN.includes(kind)) return false;
        if (kind === 'unit') return !hidden.includes(unitProfession(project.units[id]!.kind));
        if (kind === 'foundation' && part?.kind !== 'earthing') return !hidden.includes('plan');
        return !hidden.includes(
          kind === 'room' || kind === 'wall' || kind === 'opening' ? 'plan' : 'wiring',
        );
      }),
    [index, query, hidden, project, props.planOnly],
  );
  const fns: Option[] = functions.map((fn) => ({ key: fn.id, fn }));
  const found: Option[] = objects.slice(0, SHOWN).map((object) => ({
    key: `${object.kind}:${object.id}`,
    object,
  }));
  // označení se hledá častěji než název funkce, který dotazu jen vzdáleně odpovídá
  const q = searchText(query.trim());
  const best = functions[0] && searchRank(searchText(t(functions[0].name)), q) < 3;
  const groups = [
    { name: 'functions', items: fns },
    { name: 'objects', items: found },
  ].filter((g) => g.items.length);
  if (q && !best) groups.reverse();
  const options = groups.flatMap((g) => g.items);
  const at = Math.min(active, options.length - 1);
  const current = options[at];

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at, query]);

  const run = (o: Option) => {
    if (o.fn && refusal(o.fn)) return;
    if (o.object && !stillThere(o.object)) return setGone(true);
    // hledání se zavře dřív, než akce otevře další okno
    flushSync(() => {
      props.onClose();
      const state = useProjectStore.getState();
      if (state.helpOpen) state.setHelpOpen(false);
    });
    if (o.fn) o.fn.run();
    else openFound(o.object, (code) => byCode.get(code));
    requestAnimationFrame(() => {
      // nalezený objekt je vybraný ve výkresu, Enter tam otevře jeho detail
      const plan = o.object && document.querySelector<HTMLElement>('[data-testid="editor"]');
      if (plan) return plan.focus({ preventScroll: true });
      if (!document.activeElement || document.activeElement === document.body)
        document.getElementById('project-workspace')?.focus();
    });
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (isShortcut(e)) {
      e.preventDefault();
      e.currentTarget.select();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!options.length) return;
      setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
    } else if (e.key === 'Enter' && current) {
      e.preventDefault();
      run(current);
    }
  };
  const floors = project.floors;
  return (
    <>
      <input
        ref={input}
        type="text"
        role="combobox"
        className="quick-search-input"
        data-testid="quick-search-input"
        aria-label={t('search.title')}
        aria-expanded
        aria-controls={id}
        aria-autocomplete="list"
        aria-describedby={`${id}-keys`}
        {...(current && { 'aria-activedescendant': `${id}-${at}` })}
        placeholder={t('search.placeholder')}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setGone(false);
        }}
        onKeyDown={onKey}
      />
      {gone && <Notice kind="error">{t('search.gone')}</Notice>}
      <p className="hint" role="status">
        {options.length
          ? t('search.count', { f: functions.length, o: objects.length })
          : t('search.none')}
      </p>
      <div role="listbox" id={id} aria-label={t('search.results')} ref={list}>
        {groups.map((g) => (
          <div role="group" key={g.name} aria-label={t(`search.${g.name}`)}>
            <div className="quick-search-group" role="presentation">
              {t(`search.${g.name}`)}
            </div>
            {g.items.map((o) => {
              const n = options.indexOf(o);
              const why = o.fn && refusal(o.fn);
              const ob = o.object;
              return (
                <div
                  key={o.key}
                  id={`${id}-${n}`}
                  role="option"
                  aria-selected={n === at}
                  aria-disabled={!!why}
                  data-testid={o.fn ? `found-${o.fn.id}` : 'found-object'}
                  {...(ob && { 'data-kind': ob.kind, 'data-id': ob.id })}
                  onPointerMove={() => setActive(n)}
                  onClick={() => run(o)}
                >
                  <strong>
                    {o.fn ? t(o.fn.name) : ob!.label}
                    {ob?.detail && <span> · {ob.detail}</span>}
                  </strong>
                  <span>
                    {o.fn
                      ? [t(`search.area.${o.fn.area}`), why].filter(Boolean).join(' · ')
                      : [
                          t(`search.kind.${ob!.kind}`),
                          ob!.floorId && floors[ob!.floorId]?.name,
                          ob!.room,
                          ob!.tail && t('search.id', { tail: ob!.tail }),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {objects.length > SHOWN && (
        <p className="hint">{t('search.more', { n: SHOWN, total: objects.length })}</p>
      )}
      <div className="quick-search-foot">
        <span className="hint" id={`${id}-keys`}>
          {t('search.keys')}
        </span>
        {current?.fn && (
          <Action
            small
            data-testid="search-pin"
            icon={pins.includes(current.fn.id) ? <PinOffRegular /> : <PinRegular />}
            onClick={() => togglePin(current.fn.id)}
          >
            {t(pins.includes(current.fn.id) ? 'search.unpin' : 'search.pin', {
              name: t(current.fn.name),
            })}
          </Action>
        )}
        {!props.planOnly && (
          <Action small data-testid="search-edit-pins" onClick={props.edit}>
            {t('search.edit')}
          </Action>
        )}
      </div>
    </>
  );
}

/** Projekt se mohl změnit i pod otevřeným hledáním (návrat změny, MCP). */
function stillThere({ kind, id }: SearchObject) {
  const p = useProjectStore.getState().project;
  if (kind === 'foundation') return markedParts(p).some((x) => x.id === id);
  const list = {
    room: p.rooms,
    panel: p.panels,
    circuit: p.panelDevices,
    rack: p.racks,
    rackDevice: p.rackDevices,
    device: p.devices,
    unit: p.units,
    address: p.groupAddresses,
    cable: p.devices,
    wall: p.walls,
    opening: p.openings,
  }[kind];
  return id in list;
}

function PinEditor({ back }: { back: () => void }) {
  const { t } = useTranslation();
  const hidden = useModules((s) => s.disabled);
  const pins = usePins().pins.filter((id) => availableFunction(functionById.get(id)!, hidden));
  const others = FUNCTIONS.filter((x) => availableFunction(x, hidden) && !pins.includes(x.id));
  const row = (x: AppFunction, order?: number) => {
    const name = t(x.name);
    return (
      <li key={x.id} data-testid={`pin-${x.id}`}>
        <span>
          {name} <small>{t(`search.area.${x.area}`)}</small>
        </span>
        {order !== undefined && (
          <>
            <IconAction
              small
              label={t('search.up', { name })}
              icon={<ArrowUpRegular />}
              disabled={order === 0}
              onClick={() => movePin(x.id, -1)}
            />
            <IconAction
              small
              label={t('search.down', { name })}
              icon={<ArrowDownRegular />}
              disabled={order === pins.length - 1}
              onClick={() => movePin(x.id, 1)}
            />
          </>
        )}
        <IconAction
          small
          label={t(order === undefined ? 'search.pin' : 'search.unpin', { name })}
          icon={order === undefined ? <PinRegular /> : <PinOffRegular />}
          onClick={() => togglePin(x.id)}
        />
      </li>
    );
  };
  return (
    <div className="pin-editor">
      <Action small autoFocus onClick={back} data-testid="search-back">
        {t('search.back')}
      </Action>
      <p className="hint">{t('search.local')}</p>
      <h3>{t('search.pinned')}</h3>
      {pins.length ? (
        <ol data-testid="pins">{pins.map((id, i) => row(functionById.get(id)!, i))}</ol>
      ) : (
        <p>{t('search.pinnedNone')}</p>
      )}
      <h3>{t('search.others')}</h3>
      <ul>{others.map((x) => row(x))}</ul>
    </div>
  );
}

/** Oblíbené v záhlaví; co se nevejde, je v nabídce, lišta se nezvětší. */
export function Favorites({ simple, disabled }: { simple: boolean; disabled: boolean }) {
  const { t } = useTranslation();
  const { pins } = usePins();
  const refusal = useRefusal(simple);
  const hidden = useModules((s) => s.disabled);
  const items = pins.map((id) => functionById.get(id)!).filter((x) => availableFunction(x, hidden));
  return (
    <div className="favorites sep">
      {items.length > 0 && (
        <Overflow>
          <div role="group" aria-label={t('search.pinned')} data-testid="favorites">
            {items.map((x) => (
              <OverflowItem key={x.id} id={x.id}>
                <Action
                  small
                  kind="quiet"
                  disabled={disabled}
                  reason={refusal(x)}
                  data-testid={`favorite-${x.id}`}
                  onClick={x.run}
                >
                  {t(x.name)}
                </Action>
              </OverflowItem>
            ))}
            <MoreFavorites items={items} disabled={disabled} refusal={refusal} />
          </div>
        </Overflow>
      )}
    </div>
  );
}

interface MoreProps {
  items: AppFunction[];
  disabled: boolean;
  refusal: (x: AppFunction) => string | undefined;
}
function MoreFavorites({ items, disabled, refusal }: MoreProps) {
  const { t } = useTranslation();
  const { ref, isOverflowing, overflowCount } = useOverflowMenu<HTMLButtonElement>();
  if (!isOverflowing) return null;
  const label = t('search.moreFavorites', { n: overflowCount });
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <button
          ref={ref}
          type="button"
          className="ui-btn quiet small"
          data-testid="favorites-more"
          disabled={disabled}
          aria-label={label}
          title={label}
        >
          <MoreHorizontalRegular aria-hidden />
        </button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {items.map((x) => (
            <MoreItem key={x.id} item={x} reason={refusal(x)} />
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
function MoreItem({ item, reason }: { item: AppFunction; reason: string | undefined }) {
  const { t } = useTranslation();
  if (useIsOverflowItemVisible(item.id)) return null;
  return (
    <MenuItem disabled={!!reason} title={reason} onClick={item.run}>
      {t(item.name)}
    </MenuItem>
  );
}
