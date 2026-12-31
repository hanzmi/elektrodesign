import {
  zoneParams,
  legacyWallZones,
  setCableReserves,
  setAutoRoute,
  setRuleOverride,
} from '@ed/electrical';
import { updatePlacementDefaults } from '@ed/geometry';
import { useCatalog } from '../catalog';
import { ruleParam } from '@ed/rules';
import { useTranslation } from 'react-i18next';
import { openFoundation } from '../foundationNav';
import { useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { AlarmSettings } from './AlarmCheck';
import { RoutingSettings, TopologyField } from './AutoRoutePanel';
import { KnxSchemeEditor, KnxSchemeSelect } from './KnxSchemeEditor';
import { LoadSettingsFields } from './LoadBalance';
import { SupplyFields } from './Protection';
import { WiringSettings } from './ProposalPanel';
import { ProtectionDefaultsForm } from './ProtectionDefaultsForm';
import { RackSettings } from './RackSettings';
import { SizingSettings, VoltageSettings } from './CableSizing';
import { OptionalNumberField, TextField } from './fields';
import './cables.css';
import { useCableTable, useRoutingOptions } from './routing';

const ZONE_KEYS = [
  ['topFromCeilingMm', 'zoneTop'],
  ['topWidthMm', 'zoneTopWidth'],
  ['bottomFromFloorMm', 'zoneBottom'],
  ['bottomWidthMm', 'zoneBottomWidth'],
  ['verticalFromEdgeMm', 'zoneVertical'],
  ['verticalWidthMm', 'zoneVerticalWidth'],
] as const;

/** Nastavení elektro; kabelová tabulka a dimenzování jsou v Obvodech. */
export function CablesView() {
  const { t } = useTranslation();
  const { project: p, batch, dispatch } = useProjectStore();
  const { profile } = useRoutingOptions();
  const full = useCableTable();
  const zone = (k: string) => {
    const v = ruleParam(profile, p.rulesOverrides, 'ZONE.WALL', k);
    return typeof v === 'number' ? v : null;
  };
  const zonesMissing = !zoneParams(profile, p.rulesOverrides);

  return (
    <div className="cables-view" data-testid="cables-view">
      <section className="electro-settings">
        <header>
          <div>
            <h2>{t('view.cables')}</h2>
            <p className="hint">{t('electroSettings.scope')}</p>
          </div>
        </header>
        <VoltageSettings />
        <div className="electro-groups">
          <details>
            <summary data-testid="settings-supply">{t('electroSettings.supply')}</summary>
            <LoadSettingsFields central />
            <SupplyFields />
          </details>
          <details>
            <summary data-testid="settings-placement">{t('electroSettings.placement')}</summary>
            <PlacementFields />
          </details>
          <details>
            <summary data-testid="settings-circuits">{t('electroSettings.circuits')}</summary>
            <div className="electro-fields">
              <TopologyField />
              <WiringSettings />
            </div>
          </details>
          <details>
            <summary data-testid="settings-protection">{t('protectionDefaults.title')}</summary>
            <ProtectionDefaultsForm />
          </details>
          <details>
            <summary data-testid="settings-routing">{t('electroSettings.routing')}</summary>
            <div className="electro-fields">
              <RoutingSettings />
            </div>
            <div className="cables-settings">
              <fieldset>
                <legend>{t('route.zoneParams')}</legend>
                {ZONE_KEYS.map(([k, label]) => (
                  <OptionalNumberField
                    key={k}
                    label={t(`route.${label}`)}
                    value={zone(k)}
                    onCommit={(v) =>
                      dispatch(setRuleOverride({ ruleId: 'ZONE.WALL', key: k, value: v }))
                    }
                  />
                ))}
                <p className="hint">{t('route.zoneScope')}</p>
                {ZONE_KEYS.every(([k]) => zone(k) === null) && (
                  <button
                    type="button"
                    onClick={() =>
                      batch(
                        ZONE_KEYS.map(([key]) =>
                          setRuleOverride({
                            ruleId: 'ZONE.WALL',
                            key,
                            value: legacyWallZones[key],
                          }),
                        ),
                        t('route.legacyZones'),
                      )
                    }
                  >
                    {t('route.legacyZones')}
                  </button>
                )}
                {zonesMissing && <p className="hint">{t('route.zonesMissing')}</p>}
              </fieldset>
            </div>
          </details>
          <details>
            <summary data-testid="settings-reserves">{t('electroSettings.reserves')}</summary>
            <div className="cables-settings">
              <fieldset>
                <legend>{t('cables.reserves')}</legend>
                <button
                  onClick={() =>
                    dispatch(
                      setCableReserves({
                        boxMm: 300,
                        panelMm: 1500,
                        ethernetMm: 500,
                        ceilingMm: 500,
                        purchasePct: 10,
                      }),
                    )
                  }
                >
                  {t('cables.preset')}
                </button>
                {(['ceilingMm', 'ethernetMm', 'purchasePct'] as const).map((key) => (
                  <OptionalNumberField
                    key={key}
                    label={t('cables.' + key)}
                    value={p.cableReserves[key] ?? null}
                    onCommit={(value) => dispatch(setCableReserves({ [key]: value }))}
                  />
                ))}
                <OptionalNumberField
                  label={t('cables.reserveBox')}
                  value={p.cableReserves.boxMm}
                  testId="reserve-box"
                  onCommit={(v) => dispatch(setCableReserves({ boxMm: v }))}
                />
                <OptionalNumberField
                  label={t('cables.reservePanel')}
                  value={p.cableReserves.panelMm}
                  testId="reserve-panel"
                  onCommit={(v) => dispatch(setCableReserves({ panelMm: v }))}
                />
              </fieldset>
              <fieldset>
                <legend>{t('cables.checks')}</legend>
                {(['linkLimitM', 'channelLimitM', 'patchLengthM'] as const).map((key) => (
                  <OptionalNumberField
                    key={key}
                    label={t('cables.' + key)}
                    value={p.autoRoute?.[key] ?? null}
                    onCommit={(value) => {
                      if (value !== null) dispatch(setAutoRoute({ [key]: value }));
                    }}
                  />
                ))}
                {full.totals.map(
                  ({ cableType }) =>
                    cableType && (
                      <OptionalNumberField
                        key={cableType}
                        label={t('cables.radius') + ' · ' + cableType}
                        value={p.autoRoute?.bendRadiiMm?.[cableType] ?? null}
                        onCommit={(value) => {
                          const bendRadiiMm = { ...p.autoRoute?.bendRadiiMm };
                          if (value === null) delete bendRadiiMm[cableType];
                          else bendRadiiMm[cableType] = value;
                          dispatch(setAutoRoute({ bendRadiiMm }));
                        }}
                      />
                    ),
                )}
              </fieldset>
            </div>
          </details>
          <SizingSettings />
          <details>
            <summary data-testid="settings-knx">{t('electroSettings.knx')}</summary>
            <KnxSchemeSelect />
            {p.groupAddressScheme === 'roles' && <KnxSchemeEditor />}
          </details>
          <details>
            <summary data-testid="settings-data">{t('electroSettings.data')}</summary>
            <RackSettings />
            <h3>{t('electroSettings.alarm')}</h3>
            <AlarmSettings />
          </details>
        </div>
        <div className="electro-links">
          <button onClick={() => openFoundation('earthing')}>
            {t('earthing.title')}
          </button>
          <button onClick={() => useNavStore.setState({ dialog: 'energy' })}>
            {t('energy.title')}
          </button>
        </div>
      </section>
    </div>
  );
}

function PlacementFields() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { catalog } = useCatalog();
  const defaults = p.placementDefaults;
  const categories = [
    ...new Set(
      catalog.items
        .filter((i) => i.mounting === 'wall' && i.defaultHeightMm == null)
        .map((i) => i.category),
    ),
  ];
  return (
    <div className="cables-settings">
      <fieldset>
        <legend>{t('electroSettings.heights')}</legend>
        <p className="hint">{t('electroSettings.inherit')}</p>
        {categories.map((category) => (
          <OptionalNumberField
            key={category}
            testId={'placement-height-' + category}
            label={t('catalog.category.' + category) + ' (mm)'}
            min={0}
            value={defaults.heightsMm[category] ?? null}
            onCommit={(value) =>
              dispatch(updatePlacementDefaults({ heightsMm: { [category]: value } }))
            }
          />
        ))}
      </fieldset>
      <fieldset>
        <legend>{t('electroSettings.boxes')}</legend>
        {(['boxType', 'drywallBoxType'] as const).map((key) => (
          <TextField
            key={key}
            label={t('electroSettings.' + key)}
            value={defaults[key] ?? ''}
            onCommit={(value) => dispatch(updatePlacementDefaults({ [key]: value.trim() || null }))}
          />
        ))}
      </fieldset>
    </div>
  );
}
