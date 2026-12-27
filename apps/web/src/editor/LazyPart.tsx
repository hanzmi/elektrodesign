import { Component, type ReactNode, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

export class ViewBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * Obal části načítané až při použití. Nejde-li soubor stáhnout, chyba zůstane v dialogu a editor
 * s neuloženou prací běží dál.
 */
export function LazyPart({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <ViewBoundary fallback={<p role="alert">{t('lazyPart.failed')}</p>}>
      <Suspense fallback={<p role="status">{t('lazyPart.loading')}</p>}>{children}</Suspense>
    </ViewBoundary>
  );
}
