import { dinProducts, textMatcher } from '@ed/catalog';
import type { Panel, PanelDeviceKind } from '@ed/core';
import { newRailItem, railWidth } from '@ed/electrical';
import { Input } from '@fluentui/react-components';
import {
  AlertRegular,
  ArrowRepeatAllRegular,
  ArrowSwapRegular,
  BatteryChargeRegular,
  BrainCircuitRegular,
  BranchRegular,
  ChevronDownRegular,
  ClockRegular,
  DeveloperBoardRegular,
  DividerTallRegular,
  FireRegular,
  FlashOffRegular,
  FlashRegular,
  GaugeRegular,
  GridRegular,
  LineHorizontal3Regular,
  PlugConnectedRegular,
  PlugDisconnectedRegular,
  PowerRegular,
  PulseRegular,
  RouterRegular,
  ShieldCheckmarkRegular,
  ShieldRegular,
  ToggleLeftRegular,
  UsbPlugRegular,
  WeatherThunderstormRegular,
} from '@fluentui/react-icons';
import { type DragEvent, type ReactElement, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { PANEL_DRAG_TYPE, type PanelItem, panelDrag } from './panel-drag';

/** Přístroje rozvaděče po skupinách. */
const PANEL_TOOLS: { group: string; items: [PanelDeviceKind, ReactElement][] }[] = [
  {
    group: 'panelProtection',
    items: [
      ['mainSwitch', <PowerRegular key="i" />],
      ['rcd', <ShieldRegular key="i" />],
      ['breaker', <FlashRegular key="i" />],
      ['rcbo', <ShieldCheckmarkRegular key="i" />],
      ['spd', <WeatherThunderstormRegular key="i" />],
      ['fuseSwitch', <FlashOffRegular key="i" />],
      ['afdd', <FireRegular key="i" />],
    ],
  },
  {
    group: 'panelSwitching',
    items: [
      ['contactor', <ToggleLeftRegular key="i" />],
      ['relay', <ArrowRepeatAllRegular key="i" />],
      ['timer', <ClockRegular key="i" />],
      ['voltageRelay', <PulseRegular key="i" />],
      ['socketDin', <PlugDisconnectedRegular key="i" />],
      ['transformer', <AlertRegular key="i" />],
      ['dcSupply', <BatteryChargeRegular key="i" />],
      ['meter', <GaugeRegular key="i" />],
    ],
  },
  {
    group: 'panelKnx',
    items: [
      ['knxActuator', <DeveloperBoardRegular key="i" />],
      ['knxPsu', <BatteryChargeRegular key="i" />],
      ['knxBinaryInput', <PlugConnectedRegular key="i" />],
      ['knxCoupler', <BranchRegular key="i" />],
      ['knxIp', <RouterRegular key="i" />],
      ['knxUsb', <UsbPlugRegular key="i" />],
      ['knxLogic', <BrainCircuitRegular key="i" />],
      ['knxGateway', <ArrowSwapRegular key="i" />],
    ],
  },
  {
    group: 'panelTerminals',
    items: [
      ['terminalN', <LineHorizontal3Regular key="i" />],
      ['terminalPe', <GridRegular key="i" />],
      ['terminalBlock', <DividerTallRegular key="i" />],
    ],
  },
];

const DRAG = (item: PanelItem) => ({
  draggable: true,
  onDragStart: (e: DragEvent) => {
    e.dataTransfer.setData(PANEL_DRAG_TYPE, item.kind);
    e.dataTransfer.effectAllowed = 'copy';
    panelDrag.item = item;
  },
  onDragEnd: () => {
    panelDrag.item = null;
  },
});

/**
 * Co jde osadit: druhy podle funkce a pod nimi konkrétní výrobky. Klik přidá přístroj na první
 * volné místo, přetažení na zvolené místo lišty.
 */
export function PanelPalette({
  panel,
  onInsert,
}: {
  panel: Panel;
  onInsert: (item: PanelItem) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<PanelDeviceKind | null>(null);
  const products = useMemo(() => dinProducts(p), [p]);
  const searching = search.trim() !== '';
  const groups = useMemo(() => {
    const match = textMatcher(search);
    return PANEL_TOOLS.map(({ group, items }) => ({
      group,
      items: items.flatMap(([kind, icon]) => {
        const names = [t(`panelDevice.kind.${kind}`), t(`ribbon.${group}`)];
        const own = products.filter((m) => m.kind === kind);
        const found = own.filter((m) => match([...names, m.name, m.manufacturer, m.orderCode]));
        return match(names) || found.length > 0 ? [{ kind, icon, products: found }] : [];
      }),
    })).filter((g) => g.items.length > 0);
  }, [products, search, t]);
  return (
    <section className="panel-palette" aria-label={t('panelView.palette')}>
      <h3>{t('panelView.palette')}</h3>
      <Input
        size="small"
        type="search"
        value={search}
        aria-label={t('panelView.search')}
        placeholder={t('panelView.search')}
        data-testid="panel-palette-search"
        onChange={(_, d) => setSearch(d.value)}
      />
      <p className="hint">{t('ribbon.panelAddHint')}</p>
      {groups.length === 0 && (
        <p className="hint" role="status">
          {t('panelView.searchNone')}
        </p>
      )}
      {groups.map((g) => (
        <div key={g.group} role="group" aria-label={t(`ribbon.${g.group}`)}>
          <h4>{t(`ribbon.${g.group}`)}</h4>
          <div className="panel-palette-items">
            {g.items.map(({ kind, icon, products: list }) => {
              const name = t(`panelDevice.kind.${kind}`);
              const shown = list.length > 0 && (open === kind || searching);
              return (
                <div key={kind} className={`panel-palette-kind ${shown ? 'open' : ''}`}>
                  <button
                    type="button"
                    className="panel-palette-add"
                    title={name}
                    data-testid={`panel-palette-${kind}`}
                    {...DRAG({ kind })}
                    onClick={() => onInsert({ kind })}
                  >
                    {icon}
                    <span>{name}</span>
                  </button>
                  {list.length > 0 && (
                    <button
                      type="button"
                      className="panel-palette-more"
                      aria-expanded={shown}
                      aria-label={t('panelView.products', { kind: name, n: list.length })}
                      title={t('panelView.products', { kind: name, n: list.length })}
                      data-testid={`panel-palette-products-${kind}`}
                      onClick={() => setOpen(open === kind ? null : kind)}
                    >
                      {list.length}
                      <ChevronDownRegular aria-hidden />
                    </button>
                  )}
                  {shown && (
                    <ul>
                      {list.map((m) => (
                        <li key={m.code}>
                          <button
                            type="button"
                            data-testid="panel-palette-product"
                            data-code={m.code}
                            {...DRAG({ kind, modelCode: m.code })}
                            onClick={() => onInsert({ kind, modelCode: m.code })}
                          >
                            <span>{m.name}</span>
                            <small>
                              {[
                                m.manufacturer,
                                t('panelView.width', {
                                  n: railWidth(
                                    newRailItem(p, panel.id, {
                                      kind,
                                      modelCode: m.code,
                                      label: '',
                                    }),
                                  ),
                                }),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </small>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
