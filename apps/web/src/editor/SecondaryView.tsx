import { Button } from '@fluentui/react-components';
import { Component, type ReactNode, Suspense, lazy } from 'react';
import { useTranslation } from 'react-i18next';
import { type MainView, useProjectStore } from '../store';

const views = {
  topology: lazy(() => import('./Topology').then((m) => ({ default: m.Topology }))),
  knx: lazy(() => import('./KnxView').then((m) => ({ default: m.KnxView }))),
  cables: lazy(() => import('./CablesView').then((m) => ({ default: m.CablesView }))),
  panel: lazy(() => import('./PanelView').then((m) => ({ default: m.PanelView }))),
  rack: lazy(() => import('./RackView').then((m) => ({ default: m.RackView }))),
};

class ViewBoundary extends Component<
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

/** Vedlejší pohled načteme poprvé až při otevření, bez odpojení editoru půdorysu. */
function SecondaryView({ view }: { view: Exclude<MainView, 'plan'> }) {
  const { t } = useTranslation();
  const setMainView = useProjectStore((s) => s.setMainView);
  const View = views[view];
  return (
    <ViewBoundary
      fallback={
        <div className="workspace-view-status">
          <p role="alert">{t('secondaryView.failed')}</p>
          <Button onClick={() => setMainView('plan')}>{t('secondaryView.returnToPlan')}</Button>
        </div>
      }
    >
      <Suspense
        fallback={
          <p className="workspace-view-status" role="status">
            {t('secondaryView.loading')}
          </p>
        }
      >
        <View />
      </Suspense>
    </ViewBoundary>
  );
}

export const Topology = () => <SecondaryView view="topology" />;
export const KnxView = () => <SecondaryView view="knx" />;
export const CablesView = () => <SecondaryView view="cables" />;
export const PanelView = () => <SecondaryView view="panel" />;
export const RackView = () => <SecondaryView view="rack" />;
