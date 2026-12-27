import { useState } from 'react';
import { connectionOfDevice, type Id } from '@ed/core';
import {
  proposeWiring,
  isLedActuator,
  conductorSectionMm2,
  channelBreaker,
  traceToPanel,
  terminalLabel,
} from '@ed/electrical';
import { ids, useProjectStore } from '../store';
import { wiringProposal } from '../mcpData';
import { useLiveCableTable, useRoutingOptions } from './routing';

export function QuickChecks() {
  const { project: p, batch, setProposalOpen, setProposal, setFindingsOpen } = useProjectStore();
  const opts = useRoutingOptions(),
    { rows } = useLiveCableTable();
  const [chosen, setChosen] = useState<string[]>([]),
    [lead, setLead] = useState(''),
    [target, setTarget] = useState('');
  const [amp, setAmp] = useState(''),
    [curve, setCurve] = useState(''),
    [ma, setMa] = useState('');
  const [limits, setLimits] = useState<Record<string, string>>({});
  const [error, setError] = useState(''),
    [preview, setPreview] = useState<ReturnType<typeof wiringProposal>>();
  const devices = Object.values(p.panelDevices).filter(
    (d) => !d.locked && !p.panels[d.panelId]?.locked && ['breaker', 'rcbo', 'rcd'].includes(d.kind),
  );
  const label = (id: Id) => {
    const d = p.panelDevices[id]!;
    return p.panels[d.panelId]?.label + '/' + d.label;
  };
  const verifiedBranches = new Set<string>();
  const sections = new Set<string>();
  for (const c of rows) {
    if (c.kind !== 'power') continue;
    const t = traceToPanel(p, c.deviceId).terminal;
    if (!t) continue;
    const d = p.panelDevices[t.panelDeviceId];
    if (!d || isLedActuator(d)) continue;
    const guard = d.kind === 'knxActuator' ? channelBreaker(p, d, t.channel) : d;
    if (guard && chosen.includes(guard.id)) {
      verifiedBranches.add(guard.id);
      sections.add(String(conductorSectionMm2(c.cableType) ?? '?'));
    }
  }
  const run = (mode: 'led' | 'knx' | 'protect' | 'split') => {
    setError('');
    setPreview(undefined);
    try {
      if (mode === 'knx' || mode === 'led') {
        const only = new Set(
          Object.values(p.devices)
            .filter(
              (d) =>
                !d.locked &&
                !connectionOfDevice(p, d.id) &&
                opts.itemOf(d.catalogCode)?.led?.role === 'strip',
            )
            .map((d) => d.id),
        );
        if (mode === 'led' && !only.size) throw Error('Bez volných pásků.');
        const plan = proposeWiring(p, {
          ...opts,
          ids,
          ...(mode === 'knx' ? { busOnly: true, fillAddresses: true } : { only }),
        });
        if (!plan.commands.length) throw Error('Návrh neobsahuje žádné změny.');
        setFindingsOpen(false);
        setProposalOpen(true);
        setProposal(plan);
        return;
      }
      if (mode === 'split') {
        const t = traceToPanel(p, lead as Id).terminal;
        const dest = p.panelDevices[target as Id];
        if (
          !t ||
          !dest ||
          dest.id === t.panelDeviceId ||
          dest.panelId !== p.panelDevices[t.panelDeviceId]?.panelId
        )
          throw Error('Vyberte jiný jistič ve stejném rozvaděči.');
        setPreview(wiringProposal(p, { changes: [{ id: lead, targetBreakerId: target }] }, opts));
        return;
      }
      if (!chosen.length) throw Error('Vyberte přístroje.');
      if (amp && chosen.some((id) => p.panelDevices[id as Id]?.kind !== 'rcd')) {
        if (
          chosen.some(
            (id) => p.panelDevices[id as Id]?.kind !== 'rcd' && !verifiedBranches.has(id),
          ) ||
          sections.has('?')
        )
          throw Error(
            'U každého jističe musí být známý průřez síťového vedení. Přívody zdrojů bez modelovaného kabelu ověřte samostatně.',
          );
        for (const section of sections)
          if (!(Number(limits[section]) >= Number(amp)))
            throw Error('Ověřte dovolený proud pro každý průřez.');
      }
      const changes = devices
        .filter((d) => chosen.includes(d.id))
        .map((d) => ({
          id: d.id,
          ...(amp ? { ratedCurrentA: Number(amp) } : {}),
          ...(curve && d.kind !== 'rcd' ? { characteristic: curve } : {}),
          ...(ma && d.kind !== 'breaker' ? { residualMa: Number(ma) } : {}),
        }));
      setPreview(wiringProposal(p, { changes }, opts));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <details
      style={{ padding: 8, overflowWrap: 'anywhere' }}
      onChange={() => {
        setPreview(undefined);
        setError('');
      }}
    >
      <summary>Rychlé úpravy</summary>
      <button onClick={() => run('knx')}>Doplnit adresy KNX a skupiny</button>
      <button onClick={() => run('led')}>Navrhnout kanály LED</button>
      <details>
        <summary>Hromadné jištění</summary>
        {devices.map((d) => (
          <label key={d.id} style={{ display: 'block' }}>
            <input
              type="checkbox"
              checked={chosen.includes(d.id)}
              onChange={(e) =>
                setChosen(e.target.checked ? [...chosen, d.id] : chosen.filter((x) => x !== d.id))
              }
            />{' '}
            {label(d.id)} · {d.characteristic}
            {d.ratedCurrentA ?? '?'} A
          </label>
        ))}
        <label>
          Jmenovitý proud (A)
          <input type="number" min="1" value={amp} onChange={(e) => setAmp(e.target.value)} />
        </label>
        <label>
          Charakteristika
          <select value={curve} onChange={(e) => setCurve(e.target.value)}>
            <option value="">Ponechat</option>
            {['B', 'C', 'D'].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label>
          Reziduální proud (mA)
          <input type="number" min="1" value={ma} onChange={(e) => setMa(e.target.value)} />
        </label>
        <small>
          Prázdná pole zůstanou beze změny. Pro každý průřez zadejte nejnižší ověřený dovolený proud
          po zohlednění uložení a souběhů. Kontrola nenahrazuje dimenzování.
        </small>
        {[...sections].map((k) => (
          <label key={k}>
            {k} mm² · Iz (A)
            <input
              type="number"
              value={limits[k] ?? ''}
              onChange={(e) => setLimits({ ...limits, [k]: e.target.value })}
            />
          </label>
        ))}
        <button onClick={() => run('protect')}>Zkontrolovat jištění</button>
      </details>
      <details>
        <summary>Rozdělit okruh</summary>
        <label>
          Začátek přesouvané větve
          <select
            style={{ maxWidth: '100%' }}
            value={lead}
            onChange={(e) => setLead(e.target.value)}
          >
            <option value="">Vyberte prvek</option>
            {Object.values(p.devices).map((d) => {
              const t = traceToPanel(p, d.id).terminal;
              return t && ['breaker', 'rcbo'].includes(p.panelDevices[t.panelDeviceId]!.kind) ? (
                <option key={d.id} value={d.id}>
                  {terminalLabel(p, t)} · {d.label || d.catalogCode} · {d.id}
                </option>
              ) : null;
            })}
          </select>
        </label>
        <label>
          Cílový jistič
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Vyberte vývod</option>
            {devices
              .filter((d) => d.kind !== 'rcd')
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {label(d.id)}
                </option>
              ))}
          </select>
        </label>
        <button onClick={() => run('split')}>Náhled rozdělení</button>
      </details>
      {error && <p role="alert">{error}</p>}
      {preview && preview.project === p && (
        <>
          {preview.lines.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
          <button
            onClick={() => {
              batch(preview.commands, 'Rychlé úpravy');
              setPreview(undefined);
            }}
          >
            Použít změny
          </button>
        </>
      )}
    </details>
  );
}
