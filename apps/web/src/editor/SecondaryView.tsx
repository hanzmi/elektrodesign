import { Button } from '@fluentui/react-components';
import { Suspense, lazy } from 'react';
import { useTranslation } from 'react-i18next';
import { type MainView, useProjectStore } from '../store';
import { ViewBoundary } from './LazyPart';

const foundations = lazy(() =>
  import('./FoundationWorkspace').then((m) => ({ default: m.FoundationWorkspace })),
);
const views = {
  foundation: foundations,
  earthing: foundations,
  drawings: lazy(() => import('./DrawingSetPage').then((m) => ({ default: m.DrawingSetPage }))),
  plot: lazy(() => import('./PlotWorkspace').then((m) => ({ default: m.PlotWorkspace }))),
  ring: lazy(() => import('./RingReport').then((m) => ({ default: m.RingReport }))),
  topology: lazy(() => import('./Topology').then((m) => ({ default: m.Topology }))),
  circuits: lazy(() => import('./CircuitsView').then((m) => ({ default: m.CircuitsView }))),
  knx: lazy(() => import('./KnxView').then((m) => ({ default: m.KnxView }))),
  cables: lazy(() => import('./CablesView').then((m) => ({ default: m.CablesView }))),
  panel: lazy(() => import('./PanelView').then((m) => ({ default: m.PanelView }))),
  rack: lazy(() => import('./RackView').then((m) => ({ default: m.RackView }))),
  alarm: lazy(() => import('./AlarmView').then((m) => ({ default: m.AlarmView }))),
};

/** Vedlejší pohled načteme poprvé až při otevření, bez odpojení editoru půdorysu. */
function SecondaryView({ view }: { view: Exclude<MainView, 'plan' | 'site'> }) {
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
export const CircuitsView = () => <SecondaryView view="circuits" />;
export const KnxView = () => <SecondaryView view="knx" />;
export const CablesView = () => <SecondaryView view="cables" />;
export const PanelView = () => <SecondaryView view="panel" />;
export const RackView = () => <SecondaryView view="rack" />;
export const AlarmView = () => <SecondaryView view="alarm" />;
export const FoundationView = ({ view }: { view: 'foundation' | 'earthing' }) => (
  <SecondaryView view={view} />
);
export const DrawingsView = () => <SecondaryView view="drawings" />;
export const PlotView = () => <SecondaryView view="plot" />;
export const RingView = () => <SecondaryView view="ring" />;
