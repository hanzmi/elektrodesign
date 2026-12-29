import { type ReactNode, useCallback, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Panel nad pracovní plochou, který ji nechává dostupnou (Kontroly, Nápověda). Po otevření dostane
 * fokus, Escape ho zavře a fokus se vrátí na místo, odkud se otevřel.
 */
export function SideSheet(props: {
  title: string;
  label?: string;
  closeLabel: string;
  className?: string;
  testId: string;
  closeTestId?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    opener.current = document.activeElement;
    const el = ref.current!;
    // návrat do seznamu pokračuje u položky, ze které se odešlo
    (el.querySelector<HTMLElement>('[aria-current=true]') ?? el).focus({ preventScroll: true });
  }, []);
  const { onClose } = props;
  const close = useCallback(() => {
    onClose();
    const back = opener.current;
    if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus();
    else document.getElementById('project-workspace')?.focus();
  }, [onClose]);
  return (
    <aside
      ref={ref}
      className={`findings-panel${props.className ? ` ${props.className}` : ''}`}
      data-testid={props.testId}
      aria-label={props.label ?? props.title}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        // Escape výkresu by zrušil výběr pod panelem
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <header>
        <h3>{props.title}</h3>
        <button
          type="button"
          aria-label={props.closeLabel}
          title={t('window.close')}
          data-testid={props.closeTestId}
          onClick={close}
        >
          ×
        </button>
      </header>
      {props.children}
    </aside>
  );
}
