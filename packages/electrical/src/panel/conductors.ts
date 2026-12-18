import { type Id, LINE_PHASES, type LinePhase, type PanelDevice } from '@ed/core';
import { pairedOutput } from '../connections';
import { defaultModules } from './layout';
import { isBlindActuator, isLedActuator, isMainsPsu } from './supply';
import type { TreeNet, TreePin } from './tree';
import {
  FUSE_IN,
  FUSE_OUT,
  type PanelLink,
  type PanelWiring,
  type TerminalGroup,
  terminalBodies,
} from './wiring';

/**
 * Jednotlivé vodiče rozvaděče pro kreslení: odkud kam vedou, která je to žíla a kterých přístrojů
 * se týká. Společné pro čelní pohled i 3D, každý pohled si jen převede konce na souřadnice.
 */

export type ConductorEnd =
  /** Svorka přístroje: `share` = poloha od levého kraje v podílu jeho šířky. */
  | { at: 'device'; deviceId: Id; bottom: boolean; share: number }
  /** Svorka přívodu nebo vývodu; `core` null = střed fázových svorek (neznámá fáze). */
  | { at: 'terminal'; key: string; core: string | null }
  /** Přípojnice PE, N nebo MET: `share` = místo na přípojnici. */
  | { at: 'bar'; key: string; share: number };

export interface PanelConductor {
  /**
   * `link` mezi přístroji nebo z přívodu, `output` vývod ke svorce, `rcdN` N z chrániče na jeho
   * přípojnici, `nFeed` vstupní N z hlavní přípojnice, `tap` N svorek vývodů na přípojnici,
   * `bar` přívod a propojky přípojnic (PEN, PE, N, MET), `bus` sběrnice KNX mezi přístroji,
   * `peFeed` PE zdroje KNX z přípojnice.
   */
  use: 'link' | 'output' | 'rcdN' | 'nFeed' | 'tap' | 'bar' | 'bus' | 'peFeed';
  /** Vodiče se stejným `net` mají společný kmen. */
  net: string;
  /** Bok skříně, kterým vodič přechází mezi řadami. */
  gutter: 'left' | 'right';
  from: ConductorEnd;
  to: ConductorEnd;
  /** Fáze (`L1`–`L3`), `BK`/`BN`, `N`, `PE`, `V+`/`GND`, `KNX`, číslo žíly; prázdné = fáze neznámá. */
  core: string;
  /** Přístroje, kterých se vodič týká (zvýraznění); null = přívod. */
  ids: (Id | null)[];
  link?: PanelLink;
  group?: TerminalGroup;
}

export const INCOMING_KEY = 'incoming';
export const PE_BAR_KEY = 'PE';
export const MET_BAR_KEY = 'MET';
export const nBarKey = (id: Id | 'main') => `N:${id}`;
export const terminalKey = (g: Pick<TerminalGroup, 'panelDeviceId' | 'channel' | 'label'>) =>
  `out:${g.panelDeviceId}:${g.channel}:${g.label}`;

const width = (pd: PanelDevice) => Math.max(1, Math.ceil(defaultModules(pd)));

/**
 * Vstupy a výstupy přístrojů: chránič, hlavní vypínač, elektroměr a ostatní jsou napájené shora
 * a výstup mají dole; aktory a zdroje 12/24 V jsou napájené zespodu a vývod mají nahoře.
 * Jistič a RCBO na hřebenové propojce chrániče jsou napájené zespodu (propojka leží pod řadou)
 * a vývod mají nahoře; s vlastním přívodem vodičem jsou napájené shora a vývod mají dole.
 * Proud tak viditelně prochází každým přístrojem.
 */
export const fedFromBottom = (pd: Pick<PanelDevice, 'kind'>, onComb = true) =>
  pd.kind === 'breaker' || pd.kind === 'rcbo'
    ? onComb
    : pd.kind === 'knxActuator' || isMainsPsu(pd);

const isBreakerLike = (pd: Pick<PanelDevice, 'kind'>) =>
  pd.kind === 'breaker' || pd.kind === 'rcbo';

/** Fáze přívodu přístroje pro kreslení; null = neznámá, kreslí se jeden šedý vodič. */
export function conductorPhases(
  wiring: Pick<PanelWiring, 'phases'> | null,
  id: Id,
): (LinePhase | null)[] {
  const ph = wiring?.phases[id] ?? [];
  return ph.length ? ph : [null];
}

/**
 * Svorky pólů zleva doprava: L1, L2, L3 a N vpravo, jako na skutečném přístroji (jeden pól na
 * modul). Úzký přístroj má jen své fáze. Polohu N určuje typ přístroje, tady je jen obvyklá.
 */
export function devicePoles(wiring: Pick<PanelWiring, 'phases'> | null, pd: PanelDevice): string[] {
  // žaluziový aktor má dole svorky L a N napájení elektroniky
  if (pd.kind === 'knxActuator') return isBlindActuator(pd) ? ['L', 'N'] : ['L'];
  if (isMainsPsu(pd)) return [conductorPhases(wiring, pd.id)[0] ?? 'L', 'N', 'PE'];
  const n =
    pd.kind === 'rcd' ||
    pd.kind === 'rcbo' ||
    ((pd.kind === 'mainSwitch' || pd.kind === 'meter') && (pd.poles === 2 || pd.poles === 4));
  const lines =
    width(pd) >= 3 ? [...LINE_PHASES] : conductorPhases(wiring, pd.id).map((x) => x ?? 'L');
  return n ? [...lines, 'N'] : lines;
}

/** Poloha svorky pólu v podílu šířky přístroje. */
export function poleShare(
  wiring: Pick<PanelWiring, 'phases'> | null,
  pd: PanelDevice,
  pole: string | null,
): number {
  if (pd.kind === 'knxActuator')
    return (Math.max(0, devicePoles(wiring, pd).indexOf(pole ?? 'L')) + 0.5) / width(pd);
  const poles = devicePoles(wiring, pd);
  // zdroj KNX má vpravo dole ještě svorku sběrnice
  const slots = poles.length + (pd.kind === 'knxPsu' ? 1 : 0);
  const i = poles.indexOf(pole ?? 'L');
  // neznámá fáze širokého přístroje: prostřední pól
  const at = i >= 0 ? i : poles.includes('L2') && !pole ? 1 : 0;
  return (at + 0.5) / slots;
}

const channelCount = (wiring: Pick<PanelWiring, 'terminals'> | null, pd: PanelDevice) =>
  Math.max(
    pd.channels ?? 0,
    ...(wiring?.terminals ?? []).filter((x) => x.panelDeviceId === pd.id).map((x) => x.channel),
  );

/** Svorky V+ a GND nahoře: u LED aktoru za kanály, u zdroje 12/24 V jediné. */
export function dcShare(
  wiring: Pick<PanelWiring, 'terminals'> | null,
  pd: PanelDevice,
  pole: 'V+' | 'GND',
): number {
  const n = isLedActuator(pd) ? channelCount(wiring, pd) : 0;
  return (n + (pole === 'V+' ? 0.5 : 1.5)) / (n + 2);
}

/** Svorka sběrnice KNX dole vpravo (vlevo je napájení aktoru). */
export const knxShare = (pd: PanelDevice): number => (width(pd) === 1 ? 0.75 : 1 - 0.5 / width(pd));

/**
 * Svorka vývodu aktoru: kanály po celé šířce, `j` z `n` žil kanálu vedle sebe. Žaluziový aktor má
 * u kanálu tři svorky ▲, L a ▼ (`BLIND_TERMINALS`).
 */
export const BLIND_TERMINALS = ['BK', 'L', 'BN'] as const;

export function channelShare(
  wiring: Pick<PanelWiring, 'terminals'> | null,
  pd: PanelDevice,
  channel: number,
  j = 0,
  n = 1,
): number {
  // LED aktor má za kanály ještě svorky V+ a GND
  const pitch = 1 / Math.max(1, channelCount(wiring, pd) + (isLedActuator(pd) ? 2 : 0));
  return (channel - 0.5) * pitch + ((j - (n - 1) / 2) * pitch) / Math.max(2, n);
}

/** Všechny vodiče mezi zobrazenými přístroji a svorkami (bez hřebenových propojek). */
export function panelConductors(wiring: PanelWiring, devices: PanelDevice[]): PanelConductor[] {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const phasesOf = (id: Id) => conductorPhases(wiring, id);
  const dev = (pd: PanelDevice, bottom: boolean, share: number): ConductorEnd => ({
    at: 'device',
    deviceId: pd.id,
    bottom,
    share,
  });
  const bar = (key: string, share: number): ConductorEnd => ({ at: 'bar', key, share });
  const out: PanelConductor[] = [];
  const onComb = new Set(wiring.links.filter((l) => l.kind === 'busbar').map((l) => l.to));
  /** Strana přívodu přístroje (true = dole). */
  const inBottom = (pd: PanelDevice) => fedFromBottom(pd, onComb.has(pd.id));
  /** Strana vývodu ke svorkám nebo dalším přístrojům; ostatní než jističe vyvádí nahoru. */
  const outBottom = (pd: PanelDevice) => isBreakerLike(pd) && !inBottom(pd);

  for (const l of wiring.links) {
    const to = byId.get(l.to);
    const from = l.from ? byId.get(l.from) : null;
    if (!to || from === undefined || l.kind === 'busbar') continue;
    if (l.kind === 'dc' || l.kind === 'dcParallel') {
      if (!from) continue;
      const fuse =
        l.kind === 'dc' ? wiring.fuses.find((f) => f.panelDeviceId === to.id) : undefined;
      for (const pole of ['V+', 'GND'] as const) {
        const start = dev(from, false, dcShare(wiring, from, pole));
        const end = dev(to, false, dcShare(wiring, to, pole));
        const wire = (net: string, a: ConductorEnd, b: ConductorEnd) =>
          out.push({
            use: 'link',
            net,
            gutter: 'left',
            from: a,
            to: b,
            core: pole,
            ids: [l.from, l.to],
            link: l,
          });
        const net = `dc:${from.id}:${pole}`;
        if (pole === 'V+' && fuse) {
          // jištěný přívod: zdroj → pojistková svorka → aktor
          const key = terminalKey(fuse);
          const rail = fuse.railId ? byId.get(fuse.railId) : undefined;
          wire(net, start, rail ? dev(rail, false, 0.5) : { at: 'terminal', key, core: FUSE_IN });
          wire(
            `dcFuse:${to.id}`,
            rail ? dev(rail, true, 0.5) : { at: 'terminal', key, core: FUSE_OUT },
            end,
          );
        } else wire(net, start, end);
      }
      continue;
    }
    if (l.channels) {
      // jistič skupiny → L prvního kanálu, dál propojka L → L po kanálech skupiny
      if (!from) continue;
      const ph = phasesOf(from.id)[0] ?? null;
      const net = `link:${from.id}:${ph ?? ''}:${l.channels[0]}`;
      const common = (c: number) => dev(to, false, channelShare(wiring, to, c, 1, 3));
      let prev = dev(from, !inBottom(from), poleShare(wiring, from, ph));
      for (const c of l.channels) {
        out.push({
          use: 'link',
          net,
          gutter: 'left',
          from: prev,
          to: common(c),
          core: ph ?? '',
          ids: [l.from, l.to],
          link: l,
        });
        prev = common(c);
      }
      continue;
    }
    for (const ph of phasesOf(l.to))
      out.push({
        use: 'link',
        net: `link:${l.from ?? ''}:${ph ?? ''}`,
        gutter: 'left',
        from: from
          ? dev(from, !inBottom(from), poleShare(wiring, from, ph))
          : // jednofázový přívod má jen L, pak vede ze středu fázových svorek
            {
              at: 'terminal',
              key: INCOMING_KEY,
              core: ph && wiring.incoming.conductors.includes(ph) ? ph : null,
            },
        to: dev(to, inBottom(to), poleShare(wiring, to, ph)),
        core: ph ?? '',
        ids: [l.from, l.to],
        link: l,
      });
  }

  for (const g of wiring.terminals) {
    const own = byId.get(g.panelDeviceId);
    const key = terminalKey(g);
    const bodies = terminalBodies(g);
    // vodič od horní svorky přístroje k L svorce skupiny
    // (žaluzie má dva spínané směry, tedy dva vodiče)
    const blind = g.conductors.filter((c) => c === 'BK' || c === 'BN');
    const low = g.conductors.every((c) => /^(\d+|PE)$/.test(c));
    const lines = g.conductors.filter((c) => /^L\d$/.test(c));
    const live = blind.length
      ? blind
      : lines.length
        ? lines
        : low
          ? bodies.map((b) => b[0]!)
          : [bodies[0]![0]!];
    // jistič s chráničem má vlastní svorku N
    const cores = [...live, ...(g.nBar === 'device' && g.ownNPe ? ['N'] : [])];
    for (const [j, core] of cores.entries()) {
      // N aktoru napájeného jističem s chráničem vede ze svorky N tohoto jističe
      // (žaluziový aktor: ze svorky N jističe skupiny kanálu)
      const supplyId = g.supplyId ?? own?.supplyId;
      const src = core === 'N' && supplyId ? byId.get(supplyId) : own;
      if (!src || !bodies.some((b) => b.includes(core))) continue;
      if (src.channelType === 'ledCv' && isLedActuator(src)) {
        // první žíla je společný plus ze svorky V+, další po kanálech barev; náhradní nezapojené
        const channels = g.ledChannels ?? [g.channel];
        if (j > channels.length) continue;
        out.push({
          use: 'output',
          net: `${key}:${core}`,
          gutter: 'right',
          from: dev(
            src,
            outBottom(src),
            j === 0 ? dcShare(wiring, src, 'V+') : channelShare(wiring, src, channels[j - 1]!),
          ),
          to: { at: 'terminal', key, core },
          core: j === 0 ? 'V+' : core,
          ids: [g.panelDeviceId],
          group: g,
        });
        continue;
      }
      out.push({
        use: 'output',
        net: `${key}:${core}`,
        gutter: 'right',
        // aktor má svorky po kanálech, ostatní přístroje po pólech
        from: dev(
          src,
          outBottom(src),
          src.kind === 'knxActuator'
            ? blind.length && src.channelType === 'universal'
              ? // každý směr žaluzie má na univerzálním aktoru vlastní výstup dvojice
                channelShare(wiring, src, Math.min(g.channel, pairedOutput(g.channel)) + j)
              : blind.length && isBlindActuator(src)
                ? // ▲ a ▼ po stranách společného L kanálu
                  channelShare(wiring, src, g.channel, BLIND_TERMINALS.indexOf(core as 'BK'), 3)
                : channelShare(wiring, src, g.channel, j, live.length)
            : poleShare(wiring, src, core === 'L' ? (phasesOf(src.id)[0] ?? null) : core),
        ),
        to: { at: 'terminal', key, core },
        // jednofázový vývod má barvu fáze svého jističe
        core: (core === 'L' && own ? phasesOf(own.id)[0] : null) ?? core,
        ids: [g.panelDeviceId],
        group: g,
      });
    }
  }

  // N z výstupu chrániče (dole) na jeho N přípojnici
  for (const b of wiring.nBars) {
    const rcd = b.id === 'main' ? undefined : byId.get(b.id);
    if (!rcd) continue;
    out.push({
      use: 'rcdN',
      net: `rcdN:${rcd.id}`,
      gutter: 'right',
      from: dev(rcd, true, poleShare(wiring, rcd, 'N')),
      to: bar(nBarKey(rcd.id), 0.5),
      core: 'N',
      ids: [rcd.id],
    });
  }
  // vstupní N chráničů a RCBO z hlavní N přípojnice (za rozdělením PEN) nebo z N chrániče nad nimi
  for (const { id, bar: b } of wiring.neutralFeeds) {
    const pd = byId.get(id);
    if (!pd) continue;
    out.push({
      use: 'nFeed',
      net: b === 'main' ? 'nFeed' : `nFeed:${b}`,
      gutter: 'left',
      from: bar(nBarKey(b), b === 'main' ? 0.1875 : 0.25),
      to: dev(pd, inBottom(pd), poleShare(wiring, pd, 'N')),
      core: 'N',
      ids: [id],
    });
  }
  // N zdrojů KNX a 12/24 V ze stejné přípojnice jako obvody jejich jističe
  for (const { id, bar: b, breakerId } of wiring.supplyNeutrals) {
    const pd = byId.get(id);
    const breaker = byId.get(breakerId);
    if (!pd || !breaker) continue;
    out.push({
      use: 'nFeed',
      net: b === 'device' ? `nFeed:${breakerId}` : b === 'main' ? 'nFeed' : `nFeed:${b}`,
      gutter: 'left',
      from:
        b === 'device'
          ? dev(breaker, outBottom(breaker), poleShare(wiring, breaker, 'N'))
          : bar(nBarKey(b), b === 'main' ? 0.1875 : 0.25),
      to: dev(pd, true, poleShare(wiring, pd, 'N')),
      core: 'N',
      ids: [id, breakerId],
    });
  }
  for (const id of wiring.supplyEarths) {
    const pd = byId.get(id);
    if (!pd) continue;
    out.push({
      use: 'peFeed',
      net: 'peFeed',
      gutter: 'left',
      from: bar(PE_BAR_KEY, 0.2),
      to: dev(pd, true, poleShare(wiring, pd, 'PE')),
      core: 'PE',
      ids: [id],
    });
  }
  // sběrnice KNX od zdroje (nebo prvního přístroje) k ostatním přístrojům linie
  for (const b of wiring.buses) {
    const [first, ...rest] = b.ids.flatMap((id) => byId.get(id) ?? []);
    for (const pd of rest)
      out.push({
        use: 'bus',
        net: `bus:${b.lineId ?? ''}`,
        gutter: 'left',
        from: dev(first!, true, knxShare(first!)),
        to: dev(pd, true, knxShare(pd)),
        core: 'KNX',
        ids: [first!.id, pd.id],
      });
  }
  // N řadových svorek na přípojnici (PE svorek jde DIN lištou)
  for (const g of wiring.terminals) {
    if (!g.ownNPe || g.nBar === 'device' || !g.conductors.includes('N')) continue;
    if (!wiring.nBars.some((b) => b.id === g.nBar)) continue;
    out.push({
      use: 'tap',
      net: `tap:${g.nBar}`,
      gutter: 'right',
      from: { at: 'terminal', key: terminalKey(g), core: 'N' },
      to: bar(nBarKey(g.nBar), 0.8),
      core: 'N',
      ids: [g.panelDeviceId, ...(g.nBar === 'main' ? [] : [g.nBar])],
    });
  }
  // přívod přípojnic: PEN na PE a propojka na N, jinak N a PE zvlášť; MET z PE přípojnice
  const feed = (core: string, key: string, as: string) => {
    if (wiring.incoming.conductors.includes(core))
      out.push({
        use: 'bar',
        net: `bar:${core}`,
        gutter: 'left',
        from: { at: 'terminal', key: INCOMING_KEY, core },
        to: bar(key, 0.5),
        core: as,
        ids: [null],
      });
  };
  feed('PEN', PE_BAR_KEY, 'PE');
  feed('PE', PE_BAR_KEY, 'PE');
  feed('N', nBarKey('main'), 'N');
  if (wiring.incoming.penSplit)
    out.push({
      use: 'bar',
      net: 'bar:split',
      gutter: 'left',
      from: bar(PE_BAR_KEY, 0.65),
      to: bar(nBarKey('main'), 0.5),
      core: 'N',
      ids: [null],
    });
  if (wiring.incoming.met)
    out.push({
      use: 'bar',
      net: 'bar:MET',
      gutter: 'left',
      from: bar(PE_BAR_KEY, 0.35),
      to: bar(MET_BAR_KEY, 0.5),
      core: 'PE',
      ids: [null],
    });
  return out;
}

export interface CombTooth {
  deviceId: Id;
  core: string;
  share: number;
}

/** Hřebenové propojky: chránič a jističe za ním, zuby jen na odebíraných fázích. */
export function panelCombs(
  wiring: PanelWiring,
  devices: PanelDevice[],
): { from: PanelDevice; to: PanelDevice[]; phases: string[]; teeth: CombTooth[] }[] {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const members = new Map<Id, PanelDevice[]>();
  for (const l of wiring.links) {
    const to = byId.get(l.to);
    if (l.kind !== 'busbar' || !l.from || !to || !byId.has(l.from)) continue;
    members.set(l.from, [...(members.get(l.from) ?? []), to]);
  }
  return [...members].map(([id, to]) => {
    const from = byId.get(id)!;
    const used = [...LINE_PHASES, null]
      .map((ph) => ({ ph, to: to.filter((d) => conductorPhases(wiring, d.id).includes(ph)) }))
      .filter((b) => b.to.length > 0);
    return {
      from,
      to,
      phases: used.map((b) => b.ph ?? ''),
      teeth: used.flatMap((b) =>
        [from, ...b.to].map((d) => ({
          deviceId: d.id,
          core: b.ph ?? '',
          share: poleShare(wiring, d, b.ph),
        })),
      ),
    };
  });
}

/** Vodič s konci převedenými na kanály a polohy X daného pohledu. */
export interface PlacedConductor<P extends TreePin = TreePin> extends PanelConductor {
  start: P;
  end: P;
}

/** Spojí vodiče stejného `net` do rozvětvených sítí pro `planTree`. */
export function conductorNets(placed: PlacedConductor[]): TreeNet[] {
  const nets = new Map<string, TreeNet>();
  for (const w of placed) {
    const net = nets.get(w.net) ?? { id: w.net, gutter: w.gutter, pins: [] };
    nets.set(w.net, net);
    for (const q of [w.start, w.end])
      if (!net.pins.some((o) => o.channel === q.channel && o.side === q.side && o.x === q.x))
        net.pins.push({ channel: q.channel, side: q.side, x: q.x });
  }
  return [...nets.values()];
}
