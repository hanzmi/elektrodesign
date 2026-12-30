import { ArrowUndoRegular } from '@fluentui/react-icons';
import {
  type ComponentProps,
  type KeyboardEvent,
  createContext,
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { isEditable } from '../shortcuts';
import { useProjectStore } from '../store';
import { Action, Notice } from './controls';

/** Místo v záhlaví, kam obsah okna vkládá svůj výběr a vedlejší akce. */
export const WindowSlot = createContext<HTMLElement | null>(null);
export function WindowHead({ children }: { children: ReactNode }) {
  const slot = useContext(WindowSlot);
  return slot && createPortal(children, slot);
}

export interface WindowSave {
  label: string;
  /** Text důvodu = nepovedlo se, okno i vstupy zůstanou. Jinak se okno zavře. */
  run: () => string | null | void | Promise<string | null | void>;
  /** Proč teď uložit nejde. */
  reason?: string | undefined;
  /** Uložení si okno zavře samo (třeba až po přechodu jinam). */
  closesItself?: boolean;
  testId?: string;
}

interface Props extends Omit<ComponentProps<'dialog'>, 'onClose' | 'title' | 'ref'> {
  /** Název okna; přečte ho čtečka a je v záhlaví, pokud ho nenahradí `heading`. */
  label: string;
  heading?: ReactNode;
  /**
   * `live` ukládá každou změnu hned a nabízí Zpět, `draft` je návrh, který čeká na uložení,
   * `view` jen ukazuje nebo vytváří soubor.
   */
  kind: 'live' | 'draft' | 'view';
  /** Návrh má změny, které by zavření zahodilo. */
  dirty?: boolean;
  /** Právě běží práce, kterou nejde přerušit. */
  busy?: boolean;
  save?: WindowSave | undefined;
  /** Otázka před zavřením rozpracovaného návrhu. */
  ask?: string;
  /** Okno se začalo ptát: ukázat to, čeho se otázka týká. */
  onAsk?: () => void;
  closeLabel?: string | undefined;
  /** Zavře okno: volající ho přestane vykreslovat. */
  onClose: () => void;
  /** Vlastní chování křížku a Escape místo dotazu na neuložené změny. */
  onRequest?: (() => void) | undefined;
  /** Escape má v okně napřed jinou práci (zmenšit plán). true = vyřízeno. */
  onEscape?: () => boolean;
  /** Neposouvaná spodní lišta. */
  foot?: ReactNode;
  frameRef?: Ref<HTMLDivElement>;
  frameClass?: string;
  bodyRef?: RefObject<HTMLDivElement | null>;
}

/** Druhé klepnutí dvojkliku, kterým se okno zavřelo, nesmí spustit nic pod ním. */
function swallowSecondClick() {
  const stop = (e: MouseEvent) => {
    if (e.detail < 2) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const events = ['mousedown', 'mouseup', 'click', 'dblclick'] as const;
  for (const name of events) window.addEventListener(name, stop, true);
  setTimeout(() => {
    for (const name of events) window.removeEventListener(name, stop, true);
  }, 500);
}

/**
 * Společné okno (#135): záhlaví s názvem, stavem a ukončením zůstává vidět, posouvá se jen obsah.
 * Vykreslené okno je otevřené. Po zavření se fokus vrátí na tlačítko, které ho otevřelo.
 */
export function Window({
  label,
  heading,
  kind,
  dirty = false,
  busy = false,
  save,
  ask,
  closeLabel,
  onClose,
  onAsk,
  onRequest,
  onEscape,
  foot,
  frameRef,
  frameClass,
  bodyRef,
  className,
  children,
  ...rest
}: Props) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const { history, undo, redo } = useProjectStore();
  useProjectStore((s) => s.project);
  const [opened] = useState(() => history.undoDepth);
  /** Kolik kroků tohoto okna je vrácených; dřív vrácené změny odsud obnovit nejde. */
  const undone = useRef(0);
  const undoHere = () => {
    if (history.undoDepth <= opened) return;
    undone.current++;
    undo();
  };
  const historyKey = (e: KeyboardEvent<HTMLDialogElement>) => {
    const el = e.target;
    if (kind !== 'live' || asking || e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey))
      return;
    if (el instanceof HTMLElement && isEditable(el)) return;
    const k = e.key.toLowerCase();
    const redoing = k === 'y' || (k === 'z' && e.shiftKey);
    if (!redoing && k !== 'z') return;
    e.preventDefault();
    if (!history.canRedo) undone.current = 0;
    if (!redoing) undoHere();
    else if (undone.current > 0) {
      undone.current--;
      redo();
    }
  };

  useLayoutEffect(() => {
    const el = ref.current!;
    const opener = document.activeElement;
    if (!el.open) el.showModal();
    return () => {
      el.close();
      swallowSecondClick();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const askNow = () => {
    setAsking(true);
    onAsk?.();
  };
  const request = () => {
    if (busy || running.current) return;
    if (onRequest) onRequest();
    else if (dirty) askNow();
    else onClose();
  };
  const submit = async () => {
    // druhé klepnutí nesmí uložit podruhé
    if (!save || save.reason || running.current) return;
    running.current = true;
    setSaving(true);
    setError(null);
    let failure: string | null;
    try {
      failure = (await save.run()) || null;
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    }
    running.current = false;
    setSaving(false);
    setAsking(false);
    if (failure) setError(failure);
    else if (!save.closesItself) onClose();
  };
  const saveButton = (text: string) =>
    save && (
      <Action
        kind="primary"
        busy={saving}
        reason={save.reason}
        hint={t('window.saveHint')}
        {...(save.testId && { 'data-testid': save.testId })}
        onClick={() => void submit()}
      >
        {text}
      </Action>
    );

  return (
    <dialog
      aria-label={label}
      {...rest}
      ref={ref}
      className={`ui-window${className ? ` ${className}` : ''}`}
      onKeyDown={(e) => {
        rest.onKeyDown?.(e);
        historyKey(e);
        e.stopPropagation();
      }}
      onCancel={(e) => {
        // React předá i Escape z okna otevřeného uvnitř
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (onEscape?.()) return;
        if (asking) setAsking(false);
        else request();
      }}
      onClose={(e) => {
        e.stopPropagation();
        if (e.target !== e.currentTarget || e.currentTarget.open) return;
        // prohlížeč po opakovaném Escape zavře okno i bez dotazu; návrh se tím ztratit nesmí
        if (!dirty && !onRequest) return onClose();
        e.currentTarget.showModal();
        request();
      }}
    >
      <div className={`ui-window-frame${frameClass ? ` ${frameClass}` : ''}`} ref={frameRef}>
        <header className="ui-window-head">
          {heading ?? <strong className="ui-window-title">{label}</strong>}
          <div className="ui-window-slot" ref={setSlot} inert={asking} />
          {asking ? (
            <div className="ui-window-ask" role="group" aria-label={ask ?? t('window.ask')}>
              <strong role="status">{ask ?? t('window.ask')}</strong>
              {saveButton(t('window.saveClose'))}
              <Action autoFocus onClick={() => setAsking(false)}>
                {t('window.resume')}
              </Action>
              <Action kind="danger" onClick={onClose}>
                {t('window.discard')}
              </Action>
            </div>
          ) : (
            <>
              {(kind === 'live' || dirty) && (
                <span
                  className="ui-window-state"
                  title={t(dirty ? 'window.draftHint' : 'window.liveHint')}
                >
                  {t(dirty ? 'window.draft' : 'window.live')}
                </span>
              )}
              {kind === 'live' && (
                <Action
                  icon={<ArrowUndoRegular aria-hidden />}
                  disabled={history.undoDepth <= opened}
                  hint={t('window.undoHint')}
                  onClick={undoHere}
                >
                  {t('window.undo')}
                </Action>
              )}
              {saveButton(save?.label ?? '')}
              <Action disabled={busy || saving} onClick={request}>
                {closeLabel ?? t('window.close')}
              </Action>
            </>
          )}
        </header>
        {error && <Notice kind="error">{error}</Notice>}
        <WindowSlot value={slot}>
          <div className="ui-window-body" ref={bodyRef} inert={asking}>
            {children}
          </div>
          {foot && (
            <footer className="ui-window-foot" inert={asking}>
              {foot}
            </footer>
          )}
        </WindowSlot>
      </div>
    </dialog>
  );
}
