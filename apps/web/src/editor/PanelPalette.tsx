import { type PanelDeviceKind, type Panel } from '@ed/core';
import { addPanelDevice, nextPanelDeviceLabel } from '@ed/electrical';
import {
  AlertRegular,
  ArrowRepeatAllRegular,
  ArrowSwapRegular,
  BatteryChargeRegular,
  BrainCircuitRegular,
  BranchRegular,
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
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { PANEL_DRAG_TYPE, panelDrag } from './panel-drag';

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

/** Co jde osadit: klik přidá přístroj na první volné místo, přetažení na zvolené místo lišty. */
export function PanelPalette({ panel }: { panel: Panel }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  return (
    <section className="panel-palette" aria-label={t('panelView.palette')}>
      <p className="hint">{t('ribbon.panelAddHint')}</p>
      {PANEL_TOOLS.map((g) => (
        <div key={g.group} role="group" aria-label={t(`ribbon.${g.group}`)}>
          <h4>{t(`ribbon.${g.group}`)}</h4>
          <div className="panel-palette-items">
            {g.items.map(([kind, icon]) => (
              <button
                key={kind}
                type="button"
                title={t(`panelDevice.kind.${kind}`)}
                data-testid={`panel-palette-${kind}`}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(PANEL_DRAG_TYPE, kind);
                  e.dataTransfer.effectAllowed = 'copy';
                  panelDrag.kind = kind;
                }}
                onDragEnd={() => {
                  panelDrag.kind = null;
                }}
                onClick={() =>
                  dispatch(
                    addPanelDevice({
                      panelId: panel.id,
                      kind,
                      label: nextPanelDeviceLabel(p, panel.id, kind),
                      place: true,
                    }),
                  )
                }
              >
                {icon}
                <span>{t(`panelDevice.kind.${kind}`)}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
