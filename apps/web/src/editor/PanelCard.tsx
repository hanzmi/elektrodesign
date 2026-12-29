import { ENCLOSURE_MOUNTINGS, type Id, type Panel } from '@ed/core';
import { panelOverview, setPanelFeed, updateEnclosure, updatePanel } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { PanelAccessories } from './PanelAccessories';
import { OptionalNumberField, SelectField, TextField } from './fields';

const byLabel = (a: { label: string }, b: { label: string }) =>
  a.label.localeCompare(b.label, 'cs', { numeric: true });

/** Vlastnosti rozvaděče: označení, odkud je napájen a co napájí, skříň a příslušenství. */
export function PanelCard(props: {
  panel: Panel;
  onOpen: (panelId: Id, device: Id | null) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { panel } = props;
  const e = panel.enclosure;
  const o = panelOverview(p, panel.id);
  const num = (n: number) => n.toLocaleString('cs-CZ');
  const outlets = Object.values(p.panelDevices)
    .filter((d) => d.panelId !== panel.id && (d.kind === 'breaker' || d.kind === 'rcbo'))
    .sort(
      (a, b) =>
        byLabel(p.panels[a.panelId] ?? { label: '' }, p.panels[b.panelId] ?? { label: '' }) ||
        byLabel(a, b),
    );
  const twin = Object.values(p.panels).some((x) => x.id !== panel.id && x.label === panel.label);
  const link = (x: { panelId: Id; deviceId: Id | null }, testId: string, own: boolean) => {
    const at = x.deviceId && p.panelDevices[x.deviceId]?.label;
    const label = p.panels[x.panelId]?.label || '?';
    return (
      <Action
        key={x.panelId}
        small
        kind="quiet"
        data-testid={testId}
        onClick={() => props.onOpen(x.panelId, own ? x.deviceId : null)}
      >
        {at ? t(own ? 'panelView.feedFrom' : 'panelView.feedTo', { label, at }) : label}
      </Action>
    );
  };
  return (
    <>
      <TextField
        label={t('panelView.name')}
        value={panel.label}
        testId="panel-name"
        onCommit={(label) => dispatch(updatePanel({ id: panel.id, label }))}
      />
      {twin && (
        <p className="hint warn" role="status">
          {t('panelView.nameTwin')}
        </p>
      )}
      <SelectField
        label={t('panelView.feed')}
        value={panel.feedDeviceId ?? ''}
        testId="panel-feed"
        options={[
          ['', t('panelView.feedNone')],
          ...outlets.map(
            (d) => [d.id, `${p.panels[d.panelId]?.label || '?'} · ${d.label}`] as [string, string],
          ),
        ]}
        onChange={(v) =>
          dispatch(setPanelFeed({ panelId: panel.id, feedDeviceId: (v || null) as Id | null }))
        }
      />
      {(o.feed || o.feeds.length > 0) && (
        <div className="panel-feeds">
          {o.feed && (
            <p>
              <span className="meta">{t('panelView.fedVia')}</span>
              {link(o.feed, 'panel-feed-open', true)}
            </p>
          )}
          {o.feeds.length > 0 && (
            <p>
              <span className="meta">{t('panelView.feedsTo')}</span>
              {o.feeds.map((x) => link(x, 'panel-feeds-open', false))}
            </p>
          )}
        </div>
      )}
      <fieldset disabled={panel.locked}>
        <legend>{t('panelView.enclosure')}</legend>
        {o.total !== null && (
          <p className="meta" data-testid="panel-capacity">
            {t('panelView.capacity', {
              used: num(o.used),
              total: num(o.total),
              gap: num(o.largestGap ?? 0),
            })}
          </p>
        )}
        <OptionalNumberField
          label={t('panelView.rows')}
          value={e.rows}
          testId="enc-rows"
          onCommit={(v) => dispatch(updateEnclosure({ panelId: panel.id, rows: v }))}
        />
        <OptionalNumberField
          label={t('panelView.modulesPerRow')}
          value={e.modulesPerRow}
          testId="enc-per-row"
          onCommit={(v) => dispatch(updateEnclosure({ panelId: panel.id, modulesPerRow: v }))}
        />
        <OptionalNumberField
          label={t('panelView.reservePct')}
          value={e.reservePct}
          testId="enc-reserve"
          onCommit={(v) => dispatch(updateEnclosure({ panelId: panel.id, reservePct: v }))}
        />
        <SelectField
          label={t('panelView.mounting')}
          value={e.mounting ?? ''}
          options={[
            ['', t('panelView.mountingNone')],
            ...ENCLOSURE_MOUNTINGS.map(
              (m) => [m, t(`panelView.mounting_${m}`)] as [string, string],
            ),
          ]}
          onChange={(v) =>
            dispatch(
              updateEnclosure({
                panelId: panel.id,
                mounting: (v || null) as (typeof ENCLOSURE_MOUNTINGS)[number] | null,
              }),
            )
          }
        />
        <TextField
          label={t('panelView.manufacturer')}
          value={e.manufacturer ?? ''}
          onCommit={(v) => dispatch(updateEnclosure({ panelId: panel.id, manufacturer: v }))}
        />
        <TextField
          label={t('panelView.type')}
          value={e.type ?? ''}
          onCommit={(v) => dispatch(updateEnclosure({ panelId: panel.id, type: v }))}
        />
      </fieldset>
      <PanelAccessories panelId={panel.id} />
    </>
  );
}
