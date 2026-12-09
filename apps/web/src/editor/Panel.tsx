import { ChevronDownRegular, ChevronRightRegular } from '@fluentui/react-icons';
import { type ReactNode, useId, useState } from 'react';

/** Zapamatované sbalení podle titulku, aby panel při změně výběru nevyskočil znovu otevřený. */
const collapsed = new Map<string, boolean>();

/**
 * Sbalovací skupina bočního panelu (jako vlastnosti v Microsoft 365): záhlaví s šipkou, obsah
 * pod ním. Sbalení se pamatuje podle klíče (výchozí je titulek).
 */
export function Panel(props: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
  /** Klíč pro zapamatování sbalení, když titulek není text (počty, názvy). */
  storeKey?: string;
}) {
  const key = props.storeKey ?? (typeof props.title === 'string' ? props.title : '');
  const [closed, setClosed] = useState(() => (key ? (collapsed.get(key) ?? false) : false));
  const bodyId = useId();
  const toggle = () => {
    const next = !closed;
    if (key) collapsed.set(key, next);
    setClosed(next);
  };
  return (
    <section
      className={`panel${props.className ? ` ${props.className}` : ''}`}
      {...(props.testId ? { 'data-testid': props.testId } : {})}
    >
      <h3 className="panel-head">
        <button type="button" aria-expanded={!closed} aria-controls={bodyId} onClick={toggle}>
          {closed ? <ChevronRightRegular aria-hidden /> : <ChevronDownRegular aria-hidden />}
          <span>{props.title}</span>
        </button>
      </h3>
      <div id={bodyId} className="panel-body" hidden={closed}>
        {props.children}
      </div>
    </section>
  );
}
