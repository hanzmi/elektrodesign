import type { Id, Project } from '@ed/core';
import {
  ipPlan,
  isActive,
  lvPorts,
  removeNetAddress,
  removeVlan,
  setNetAddress,
  setVlan,
} from '@ed/lowvoltage';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { deviceCaption } from '../proposalText';
import { useProjectStore } from '../store';
import { useCircuitLabels } from './circuit-labels';
import { NumberField, TextField } from './fields';
import { Action } from '../ui/controls';

/** „192.168.10.100 – 192.168.10.199“ → rozsah; prázdné = bez DHCP, undefined = nečitelné. */
export function parseRange(text: string): { from: string; to: string } | null | undefined {
  if (!text.trim()) return null;
  const [from, to, ...rest] = text.split(/[-–]/).map((s) => s.trim());
  return from && to && !rest.length ? { from, to } : undefined;
}
const freeVid = (p: Project) => {
  const used = new Set(Object.values(p.vlans).map((v) => v.vid));
  let vid = 10;
  while (used.has(vid)) vid += 10;
  return vid;
};

/** VLAN, podsítě a adresy s konflikty. */
export function VlanPlan() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const { vlans, addresses } = useMemo(() => ipPlan(p), [p]);
  const [target, setTarget] = useState('');
  const [vlanChoice, setVlanChoice] = useState('');
  const owners = [
    ...Object.values(p.rackDevices)
      .filter(isActive)
      .map((d) => ({
        id: d.id,
        rack: true,
        locked: d.locked,
        name: `${p.racks[d.rackId]?.label}/${d.label}`,
      })),
    ...Object.values(p.devices)
      .filter((d) => lvPorts(byCode.get(d.catalogCode) ?? null).data > 0)
      .map((d) => ({
        id: d.id,
        rack: false,
        locked: d.locked,
        name: deviceCaption(p, d.id, byCode, labels),
      })),
  ];
  const vlan = vlans.find((v) => v.id === vlanChoice) ?? vlans[0];
  const free = owners.filter(
    (o) =>
      !o.locked &&
      !addresses.some((a) => a.vlanId === vlan?.id && (a.deviceId ?? a.rackDeviceId) === o.id),
  );
  const owner = free.find((o) => o.id === target) ?? free[0];
  const nameOf = (a: { deviceId: Id | null; rackDeviceId: Id | null }) => {
    if (a.deviceId) return deviceCaption(p, a.deviceId, byCode, labels);
    const d = p.rackDevices[a.rackDeviceId!]!;
    return `${p.racks[d.rackId]?.label}/${d.label}`;
  };
  const issues = (list: readonly string[]) =>
    list.length ? list.map((x) => <div key={x}>{t(`vlan.issue.${x}`)}</div>) : t('network.ok');

  return (
    <section className="knx-line" data-testid="vlan-plan">
      <h3>{t('vlan.title')}</h3>
      <p className="hint">{t('vlan.hint')}</p>
      <button
        data-testid="vlan-add"
        onClick={() => {
          const vid = freeVid(p);
          dispatch(setVlan({ vid, name: `VLAN ${vid}` }));
        }}
      >
        {t('vlan.add')}
      </button>
      {vlans.length > 0 && (
        <div className="table-scroll">
          <table className="ui-table">
            <thead>
              <tr>
                {['vid', 'name', 'subnet', 'gateway', 'dhcp', 'state'].map((k) => (
                  <th key={k}>{t(`vlan.${k}`)}</th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {vlans.map((v) => {
                const save = (change: Parameters<typeof setVlan>[0]) =>
                  dispatch(setVlan({ id: v.id, ...change }));
                const field = (key: 'subnet' | 'gateway') => (
                  <td>
                    <fieldset className="plain" disabled={v.locked}>
                      <TextField
                        label=""
                        value={v[key] ?? ''}
                        testId={`vlan-${key}`}
                        onCommit={(x) => save({ [key]: x.trim() || null })}
                      />
                    </fieldset>
                  </td>
                );
                return (
                  <tr key={v.id} data-testid="vlan-row">
                    <td>
                      <fieldset className="plain" disabled={v.locked}>
                        <NumberField label="" value={v.vid} onCommit={(vid) => save({ vid })} />
                      </fieldset>
                    </td>
                    <td>
                      <fieldset className="plain" disabled={v.locked}>
                        <TextField
                          label=""
                          value={v.name}
                          testId="vlan-name"
                          onCommit={(name) => save({ name })}
                        />
                      </fieldset>
                    </td>
                    {field('subnet')}
                    {field('gateway')}
                    <td>
                      <fieldset className="plain" disabled={v.locked}>
                        <TextField
                          label=""
                          value={v.dhcp ? `${v.dhcp.from} – ${v.dhcp.to}` : ''}
                          testId="vlan-dhcp"
                          onCommit={(x) => {
                            const dhcp = parseRange(x);
                            if (dhcp !== undefined) save({ dhcp });
                          }}
                        />
                      </fieldset>
                    </td>
                    <td data-testid="vlan-state" className={v.issues.length ? 'warn' : ''}>
                      {issues(v.issues)}
                    </td>
                    <td>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={v.locked}
                          onChange={(e) => save({ locked: e.target.checked })}
                        />
                        {t('network.locked')}
                      </label>
                      <Action
                        kind="danger"
                        small
                        disabled={v.locked || v.addresses > 0}
                        onClick={() => dispatch(removeVlan({ id: v.id }))}
                      >
                        {t('network.remove')}
                      </Action>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {vlan && (
        <div className="knx-line-fields">
          <label>
            {t('vlan.owner')}
            <select
              data-testid="address-owner"
              value={owner?.id ?? ''}
              onChange={(e) => setTarget(e.target.value)}
            >
              {free.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            VLAN
            <select
              data-testid="address-vlan"
              value={vlan.id}
              onChange={(e) => setVlanChoice(e.target.value)}
            >
              {vlans.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.vid} · {v.name}
                </option>
              ))}
            </select>
          </label>
          <button
            data-testid="address-add"
            disabled={!owner}
            onClick={() =>
              owner &&
              dispatch(
                setNetAddress({
                  vlanId: vlan.id,
                  ...(owner.rack ? { rackDeviceId: owner.id } : { deviceId: owner.id }),
                }),
              )
            }
          >
            {t('vlan.addAddress')}
          </button>
        </div>
      )}
      {addresses.length > 0 && (
        <div className="table-scroll">
          <table className="ui-table">
            <thead>
              <tr>
                <th>{t('vlan.owner')}</th>
                <th>VLAN</th>
                <th>{t('vlan.ip')}</th>
                <th>{t('vlan.state')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {addresses.map((a) => {
                const fixed = !!(
                  a.deviceId ? p.devices[a.deviceId] : p.rackDevices[a.rackDeviceId!]
                )?.locked;
                return (
                  <tr key={a.id} data-testid="address-row">
                    <td>{nameOf(a)}</td>
                    <td>{a.vid}</td>
                    <td>
                      <fieldset className="plain" disabled={a.locked || fixed}>
                        <TextField
                          label=""
                          value={a.ip ?? ''}
                          testId="address-ip"
                          onCommit={(x) =>
                            dispatch(setNetAddress({ id: a.id, ip: x.trim() || null }))
                          }
                        />
                      </fieldset>
                    </td>
                    <td data-testid="address-state" className={a.issues.length ? 'warn' : ''}>
                      {issues(a.issues.map((x) => `address.${x}`))}
                    </td>
                    <td>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={a.locked}
                          disabled={fixed}
                          onChange={(e) =>
                            dispatch(setNetAddress({ id: a.id, locked: e.target.checked }))
                          }
                        />
                        {t('network.locked')}
                      </label>
                      <Action
                        kind="danger"
                        small
                        disabled={a.locked || fixed}
                        onClick={() => dispatch(removeNetAddress({ id: a.id }))}
                      >
                        {t('network.remove')}
                      </Action>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
