import {
  CheckmarkCircleRegular,
  DeleteRegular,
  ErrorCircleRegular,
  InfoRegular,
  WarningRegular,
} from '@fluentui/react-icons';
import type { ComponentProps, KeyboardEvent, ReactNode } from 'react';

/** Společné ovládací prvky (#133). Kdy který použít, popisuje docs/ux/UX-02a.md. */

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

type ActionProps = Omit<ComponentProps<'button'>, 'title'> & {
  /** Hlavní krok je v pohledu jeden, `danger` něco maže nebo nejde vzít zpět. */
  kind?: 'primary' | 'secondary' | 'danger' | 'quiet';
  icon?: ReactNode;
  small?: boolean;
  /** Akce běží: tlačítko čeká a druhé klepnutí nic nespustí. */
  busy?: boolean;
  /** Proč akce teď nejde. Tlačítko zůstane dosažitelné klávesou Tab a důvod se přečte. */
  reason?: string | undefined;
  /** Nápověda po najetí. */
  hint?: string;
};

export function Action({
  kind = 'secondary',
  icon,
  small,
  busy,
  reason,
  hint,
  className,
  children,
  onClick,
  ...rest
}: ActionProps) {
  const blocked = busy || !!reason;
  const mark = icon ?? (kind === 'danger' && <DeleteRegular aria-hidden />);
  return (
    <button
      type="button"
      {...rest}
      className={cx('ui-btn', kind !== 'secondary' && kind, small && 'small', className)}
      title={reason ?? hint}
      {...(blocked && { 'aria-disabled': true })}
      {...(busy && { 'aria-busy': true })}
      onClick={(e) => {
        // zablokované odesílací tlačítko nesmí odeslat formulář
        if (blocked) e.preventDefault();
        else onClick?.(e);
      }}
    >
      {busy ? <span className="ui-spinner" aria-hidden /> : mark}
      {children}
    </button>
  );
}

/** Tlačítko jen s ikonou. Název je povinný, přečte ho čtečka a ukáže se po najetí. */
export function IconAction({
  label,
  icon,
  className,
  ...rest
}: Omit<ActionProps, 'children' | 'hint' | 'icon'> & { label: string; icon: ReactNode }) {
  return (
    <Action
      {...rest}
      icon={icon}
      hint={label}
      aria-label={label}
      className={cx('only-icon', className)}
    />
  );
}

interface SwitcherProps<T extends string> {
  label: string;
  value: T;
  options: readonly (readonly [T, ReactNode])[];
  onChange: (value: T) => void;
  /** `tabs` mění obsah pod sebou, `choice` přepíná jednu hodnotu. */
  kind?: 'tabs' | 'choice';
  disabled?: boolean;
  /** Předpona data-testid jednotlivých voleb. */
  testId?: string;
  /** Volby se soukromými údaji, které MCP nesmí číst. */
  secret?: readonly T[];
}

/** Záložky a přepínač hodnot. V záložkách posouvají výběr šipky, Home a End. */
export function Switcher<T extends string>({
  label,
  value,
  options,
  onChange,
  kind = 'choice',
  disabled,
  testId,
  secret,
}: SwitcherProps<T>) {
  const tabs = kind === 'tabs';
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = options.findIndex(([v]) => v === value);
    const next = {
      ArrowRight: (at + 1) % options.length,
      ArrowLeft: (at - 1 + options.length) % options.length,
      Home: 0,
      End: options.length - 1,
    }[e.key];
    if (!tabs || next === undefined) return;
    e.preventDefault();
    onChange(options[next]![0]);
    (e.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <div
      className={cx('ui-switch', kind)}
      role={tabs ? 'tablist' : 'group'}
      aria-label={label}
      onKeyDown={move}
    >
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          className="ui-btn"
          disabled={disabled}
          {...(tabs
            ? { role: 'tab', 'aria-selected': v === value, tabIndex: v === value ? 0 : -1 }
            : { 'aria-pressed': v === value })}
          {...(testId && { 'data-testid': `${testId}${v}` })}
          {...(secret?.includes(v) && { 'data-mcp-private': '' })}
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

const NOTICE = {
  info: InfoRegular,
  ok: CheckmarkCircleRegular,
  warning: WarningRegular,
  error: ErrorCircleRegular,
};
/** Zpráva se symbolem, aby stav nebyl poznat jen podle barvy. Chybu čtečka přečte hned. */
export function Notice({
  kind,
  children,
  ...rest
}: ComponentProps<'div'> & { kind: keyof typeof NOTICE }) {
  const Icon = NOTICE[kind];
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} {...rest} className={cx('ui-notice', kind)}>
      <Icon aria-hidden />
      <div>{children}</div>
    </div>
  );
}
