import { PlanLabel } from './PlanLabel';
import { labelPlace } from './label-layout';
import { type Id, type Point, type Project, connectionOfDevice, isAssemblyBridge } from '@ed/core';
import {
  type LinkStatus,
  type RoutedCable,
  circuitDevices,
  isContact,
  isExtraLowVoltage,
  isPowered,
  isWiredToController,
  linkStatus,
  panelByDevice,
  panelFeeder,
  traceToPanel,
} from '@ed/electrical';
import { Fragment, memo } from 'react';
import { Circle, Group, Line } from 'react-konva';
import { shiftSegment } from '@ed/geometry';
import { BendHandles } from './BendHandles';
import type { LinkLayer as Layer } from '../store';
import { outputPoint, statusPoint, travellerWires } from './SwitchTerminals';
import { type DeviceView, symbolCenter } from './DeviceLayer';

const POWER = '#e8710a';
const CONTROL = '#0e9384';
const HIGHLIGHT = '#175cd3';
/** Sběrnicový kabel KNX vedený po trasách (M4). */
const BUS = '#099250';
/** Vodiče bezpotenciálových kontaktů na binární vstup. */
const SIGNAL = '#4e5ba6';
/** Datové a televizní kabely do racku. */
const DATA = '#c11574';
/** Navržená (ještě nepřijatá) čára z návrhu zapojení (M3b). */
const PREVIEW = '#7a5af8';
const STATUS: Record<LinkStatus, string> = {
  connected: '#12b76a',
  open: '#f79009',
  none: '#98a2b3',
};

/** Barva popisku obvodu jako ve výkresech: osvětlení a jeho ovládání modře, ostatní červeně. */
const labelColor = (v: DeviceView) =>
  v.item?.category === 'luminaire' || v.item?.category === 'switch' ? '#0000d6' : '#e00000';

/**
 * Propojení v půdorysu (M3a): prvek → předchozí prvek → rozvaděč; s trasami (M4) kabel po trase,
 * bez trasy přímá úsečka,
 * ovládací vazby čárkovaně, ikona stavu u prvku a štítek obvodu. Vybraný řetěz se zvýrazní.
 * Překreslí se, jen když se změní vstupy, proto mají být stálé.
 */
export const LinkLayer = memo(function LinkLayer(props: {
  project: Project;
  views: DeviceView[];
  /** Prvky skryté v zobrazení: jejich kabely, vazby a štítky se nekreslí. */
  hidden?: ReadonlySet<Id>;
  /** Prvky, jejichž silový kabel kreslí jiná vrstva (trasy obvodů). */
  drawnElsewhere?: ReadonlySet<string> | undefined;
  layer: Layer;
  selectedId: Id | null;
  labels: Map<Id, string>;
  showLabels: boolean;
  px: (n: number) => number;
  /**
   * Přesný přepočet px → mm pro kuličky zalomení (`px` má nejmenší hodnotu a při velkém
   * přiblížení by je zvětšil); null = není vybraný vodič, takže se vrstva nepřekresluje.
   */
  handlePx: ((n: number) => number) | null;
  /** Náhled návrhu: prvky s novým připojením a nové vazby (ovladač|cíl). */
  preview?: { devices: Set<Id>; links: Set<string> } | undefined;
  /** Kabely po trasách (M4) podle klíče `prvek#druh`; bez trasy zůstane přímá čára. */
  cables?: Map<string, RoutedCable> | undefined;
  floorId?: Id | undefined;
  /** Barva kabelu podle zvoleného režimu (typ, obvod); null = výchozí barva druhu. */
  colorOf?: ((c: RoutedCable) => string | null) | undefined;
  /** Nástroj Výběr (M4b): vodič jde vybrat kliknutím a zalomit kuličkami. */
  selectable?: boolean | undefined;
  /** Se zapnutým nástrojem Ctrl+klik propustí klik ke kreslení. */
  ctrlDraws?: boolean | undefined;
  selectedCable?: { deviceId: Id; kind: RoutedCable['kind'] } | null | undefined;
  bendIndex?: number | undefined;
  onPointClick?: ((index: number) => void) | undefined;
  onSelectCable?: ((deviceId: Id, kind: RoutedCable['kind']) => void) | undefined;
  /** Nové body zalomení vybraného vodiče (vnitřní body jeho čáry v tomto podlaží). */
  onBend?: ((c: RoutedCable, bends: Point[]) => void) | undefined;
  snap?: (() => Point | null) | undefined;
}) {
  const { project: p, views, layer, selectedId, px } = props;
  if (layer === 'off') return null;
  const byId = new Map(views.map((v) => [v.device.id, v]));
  const centerOf = (id: Id): Point | null => {
    const v = byId.get(id);
    return v ? symbolCenter(v) : null;
  };
  /** Bod přístroje = značka rozvaděče, pokud je na tomto podlaží. */
  const panelDevicePoint = (panelDeviceId: Id): Point | null => {
    const pd = p.panelDevices[panelDeviceId];
    const panel = pd ? p.panels[pd.panelId] : undefined;
    return panel ? centerOf(panel.deviceId) : null;
  };

  // zvýraznění: cesta k rozvaděči + celý obvod vybraného prvku (u rozvaděče všechny jeho obvody)
  const hot = new Set<Id>();
  if (selectedId) {
    const panel = panelByDevice(p, selectedId);
    if (panel) {
      for (const c of Object.values(p.connections))
        if (c.to.kind === 'panelDevice' && p.panelDevices[c.to.panelDeviceId]?.panelId === panel.id)
          for (const d of [c.deviceId, ...circuitDevices(p, c.to)]) hot.add(d);
    } else {
      const tr = traceToPanel(p, selectedId);
      for (const d of tr.path) hot.add(d);
      if (tr.terminal) for (const d of circuitDevices(p, tr.terminal)) hot.add(d);
    }
    for (const l of Object.values(p.controlLinks)) {
      if (l.controllerId === selectedId && l.target.kind === 'device') hot.add(l.target.deviceId);
      if (l.target.kind === 'device' && l.target.deviceId === selectedId) hot.add(l.controllerId);
    }
  }
  const selCable = props.selectedCable ?? null;
  const isSelCable = (deviceId: Id, kind: RoutedCable['kind']) =>
    selCable !== null && selCable.deviceId === deviceId && selCable.kind === kind;
  if (selCable) hot.add(selCable.deviceId);
  const dim = (selectedId !== null || selCable !== null) && hot.size > 0;
  const pickable = props.selectable === true && props.onSelectCable !== undefined;
  /** Klik na vodič ho vybere (jen v nástroji Výběr). */
  const pick = (deviceId: Id, kind: RoutedCable['kind']) =>
    pickable
      ? {
          listening: true,
          hitStrokeWidth: Math.max(px(10), 60),
          onClick: (ev: { cancelBubble: boolean; evt: { ctrlKey: boolean } }) => {
            if (props.ctrlDraws && ev.evt.ctrlKey) return;
            ev.cancelBubble = true;
            props.onSelectCable!(deviceId, kind);
          },
        }
      : { listening: false };
  const showPower = layer === 'power' || layer === 'all';
  const showControl = layer === 'knx' || layer === 'all';
  const w = Math.max(px(2), 18);

  const lines: React.ReactNode[] = [];
  /** Lomená čára kabelu na tomto podlaží (úseky mezi body téhož podlaží). */
  const cablePoints = (c: RoutedCable | undefined): number[][] | null => {
    if (!c || c.status === 'noRoute' || c.points.length < 2 || !props.floorId) return null;
    const runs: number[][] = [];
    let cur: number[] = [];
    for (const pt of c.lintelDetour ? c.points : (c.planPoints ?? c.points)) {
      if (pt.floorId === props.floorId) cur.push(pt.x, pt.y);
      else {
        if (cur.length >= 4) runs.push(cur);
        cur = [];
      }
    }
    if (cur.length >= 4) runs.push(cur);
    return runs;
  };
  if (showPower)
    for (const c of Object.values(p.connections)) {
      // propojka zásuvek v rámečku je uvnitř krabice – bez čáry
      if (
        isAssemblyBridge(p, c) ||
        props.hidden?.has(c.deviceId) ||
        props.drawnElsewhere?.has(c.deviceId)
      )
        continue;
      const a = centerOf(c.deviceId);
      const b =
        c.to.kind === 'device' ? centerOf(c.to.deviceId) : panelDevicePoint(c.to.panelDeviceId);
      if (!a || !b) continue;
      const isHot = hot.has(c.deviceId);
      const isNew = props.preview?.devices.has(c.deviceId) ?? false;
      const kind = isContact(byId.get(c.deviceId)?.item ?? null) ? 'signal' : 'power';
      const base = kind === 'signal' ? SIGNAL : POWER;
      const cable = props.cables?.get(`${c.deviceId}#${kind}#0`);
      const runs = isNew ? null : cablePoints(cable);
      if (runs) {
        runs.forEach((pts, i) =>
          lines.push(
            <Line
              key={`${c.id}-${i}`}
              points={pts}
              stroke={isHot ? HIGHLIGHT : ((cable && props.colorOf?.(cable)) ?? base)}
              strokeWidth={isHot ? w * 1.8 : w}
              {...(cable?.status === 'free' ? { dash: [w * 2, w * 2] } : {})}
              opacity={dim && !isHot ? 0.3 : 0.9}
              lineJoin="round"
              {...pick(c.deviceId, kind)}
              data-testid="cable-line"
            />,
          ),
        );
        continue;
      }
      // svorky spínačů: světlo vede z výstupu řazení 5, schodišťové zapojení dvěma vodiči
      const from = c.to.kind === 'device' ? byId.get(c.to.deviceId) : undefined;
      const own = byId.get(c.deviceId);
      const wires =
        c.traveller && from && own
          ? travellerWires(p, own, from)
          : [[a, (from && outputPoint(p, from, c.deviceId)) ?? b] as const];
      wires.forEach(([q, s], i) =>
        lines.push(
          <Line
            key={i === 0 ? c.id : `${c.id}-${i}`}
            points={[q.x, q.y, s.x, s.y]}
            stroke={
              isNew ? PREVIEW : isHot ? HIGHLIGHT : ((cable && props.colorOf?.(cable)) ?? base)
            }
            strokeWidth={isHot || isNew ? w * 1.8 : w}
            {...(isNew || cable?.status === 'noRoute' ? { dash: [w * 3, w * 2] } : {})}
            opacity={dim && !isHot ? 0.3 : 0.9}
            {...(isNew ? { listening: false } : pick(c.deviceId, kind))}
            data-testid={isNew ? 'link-line-preview' : 'link-line'}
          />,
        ),
      );
    }
  // přívody podružných rozvaděčů
  if (showPower && props.cables)
    for (const c of props.cables.values()) {
      if (
        c.kind !== 'power' ||
        connectionOfDevice(p, c.deviceId) ||
        !panelFeeder(p, c.deviceId) ||
        props.hidden?.has(c.deviceId) ||
        props.drawnElsewhere?.has(c.deviceId)
      )
        continue;
      const a = centerOf(c.deviceId);
      const b = centerOf(c.toDeviceId);
      const runs = cablePoints(c) ?? (a && b ? [[a.x, a.y, b.x, b.y]] : []);
      const isHot = selectedId === c.deviceId || isSelCable(c.deviceId, 'power');
      runs.forEach((pts, i) =>
        lines.push(
          <Line
            key={`feeder-${c.deviceId}-${i}`}
            points={pts}
            stroke={isHot ? HIGHLIGHT : (props.colorOf?.(c) ?? POWER)}
            strokeWidth={isHot ? w * 1.8 : w}
            {...(c.status === 'route' || c.status === 'frozen' ? {} : { dash: [w * 2, w * 2] })}
            opacity={dim && !isHot ? 0.3 : 0.9}
            lineJoin="round"
            {...pick(c.deviceId, 'power')}
            data-testid="feeder-line"
          />,
        ),
      );
    }
  if (showControl && props.cables)
    for (const c of props.cables.values()) {
      if (
        c.kind !== 'bus' ||
        props.hidden?.has(c.deviceId) ||
        props.drawnElsewhere?.has('bus:' + c.deviceId)
      )
        continue;
      const isHot =
        selectedId === c.deviceId || selectedId === c.toDeviceId || isSelCable(c.deviceId, 'bus');
      const runs = cablePoints(c) ?? [];
      if (!runs.length && c.status === 'noRoute') {
        const a = centerOf(c.deviceId);
        const b = centerOf(c.toDeviceId);
        if (a && b) runs.push([a.x, a.y, b.x, b.y]);
      }
      runs.forEach((pts, i) =>
        lines.push(
          <Line
            key={`bus-${c.deviceId}-${i}`}
            points={pts}
            stroke={isHot ? HIGHLIGHT : (props.colorOf?.(c) ?? BUS)}
            strokeWidth={isHot ? w * 1.5 : w}
            {...(c.status === 'route' || c.status === 'frozen' ? {} : { dash: [w * 2, w * 2] })}
            opacity={dim && !isHot ? 0.3 : 0.9}
            lineJoin="round"
            {...pick(c.deviceId, 'bus')}
            data-testid="bus-line"
          />,
        ),
      );
    }
  // datové a televizní kabely: ve vrstvě Vše, u vybraného prvku vždy
  if (props.cables) {
    const drawn = new Set<string>();
    for (const c of props.cables.values()) {
      if (c.kind !== 'data' && c.kind !== 'coax') continue;
      const isHot = selectedId === c.deviceId || isSelCable(c.deviceId, c.kind);
      // kabely dvojzásuvky vedou souběžně, stačí jedna čára
      const key = c.kind + ':' + c.deviceId;
      if (
        drawn.has(key) ||
        (layer !== 'all' && !isHot) ||
        props.hidden?.has(c.deviceId) ||
        props.drawnElsewhere?.has(key)
      )
        continue;
      drawn.add(key);
      const a = centerOf(c.deviceId);
      const b = centerOf(c.toDeviceId);
      const runs = cablePoints(c) ?? (a && b ? [[a.x, a.y, b.x, b.y]] : []);
      runs.forEach((pts, i) =>
        lines.push(
          <Line
            key={`${key}-${i}`}
            points={pts}
            stroke={isHot ? HIGHLIGHT : (props.colorOf?.(c) ?? DATA)}
            strokeWidth={isHot ? w * 1.8 : w}
            {...(c.status === 'route' || c.status === 'frozen' ? {} : { dash: [w * 2, w * 2] })}
            opacity={dim && !isHot ? 0.3 : 0.9}
            lineJoin="round"
            {...pick(c.deviceId, c.kind)}
            data-testid="data-line"
          />,
        ),
      );
    }
  }
  if (showControl || showPower)
    for (const l of Object.values(p.controlLinks)) {
      if (
        props.hidden?.has(l.controllerId) ||
        (l.target.kind === 'device' && props.hidden?.has(l.target.deviceId))
      )
        continue;
      const ctrl = byId.get(l.controllerId);
      // v silnoproudu jen klasické ovladače, a jen kde vodič ke světlu nekreslí už připojení
      if (
        !showControl &&
        (l.target.kind !== 'device' ||
          !isPowered(ctrl?.item ?? null) ||
          isWiredToController(p, l.controllerId, l.target.deviceId))
      )
        continue;
      const a =
        (ctrl && l.target.kind === 'device' && outputPoint(p, ctrl, l.target.deviceId)) ||
        centerOf(l.controllerId);
      const b =
        l.target.kind === 'device'
          ? centerOf(l.target.deviceId)
          : l.target.kind === 'channel'
            ? panelDevicePoint(l.target.panelDeviceId)
            : null;
      if (!a || !b) continue;
      const isHot =
        selectedId === l.controllerId ||
        (l.target.kind === 'device' && l.target.deviceId === selectedId);
      const isNew =
        props.preview?.links.has(`${l.controllerId}|${JSON.stringify(l.target)}`) ?? false;
      lines.push(
        <Line
          key={l.id}
          points={[a.x, a.y, b.x, b.y]}
          stroke={isNew ? PREVIEW : isHot ? HIGHLIGHT : CONTROL}
          strokeWidth={isHot ? w * 1.5 : w}
          dash={[w * 4, w * 3]}
          opacity={dim && !isHot ? 0.3 : 0.9}
          listening={false}
        />,
      );
    }

  // kuličky vybraného vodiče: jen když celá jeho čára leží v tomto podlaží
  let handles: React.ReactNode = null;
  const sc = selCable ? props.cables?.get(`${selCable.deviceId}#${selCable.kind}#0`) : undefined;
  const scLocked =
    sc !== undefined &&
    Object.values(p.cables).some(
      (x) => x.deviceId === sc.deviceId && x.kind === sc.kind && x.locked,
    );
  const { handlePx } = props;
  if (sc && pickable && !scLocked && props.onBend && handlePx) {
    let pts: Point[] = sc.planPoints ?? (sc.points.length >= 2 ? sc.points : []);
    if (pts.length < 2) {
      const a = centerOf(sc.deviceId);
      const b = centerOf(sc.toDeviceId);
      pts = a && b ? [a, b] : [];
    }
    const sameFloor = sc.points.every((pt) => pt.floorId === props.floorId);
    if (pts.length >= 2 && sameFloor) {
      const xy = pts.map((q) => ({ x: q.x, y: q.y }));
      const inner = xy.slice(1, -1);
      const onBend = props.onBend;
      handles = (
        <BendHandles
          points={xy}
          editable={() => sc.status === 'free'}
          radius={Math.max(handlePx(6), w * 1.2)}
          color={HIGHLIGHT}
          snap={props.snap ?? (() => null)}
          name="cable-bend"
          activeIndex={props.bendIndex}
          onPointClick={props.onPointClick}
          onClick={() => props.onSelectCable?.(sc.deviceId, sc.kind)}
          magnet={handlePx(10)}
          onSplit={(i, at) => onBend(sc, [...inner.slice(0, i), at, ...inner.slice(i)])}
          onShift={(i, by) => onBend(sc, shiftSegment(xy, i, by).slice(1, -1))}
          onMove={(i, at) =>
            onBend(
              sc,
              inner.map((q, k) => (k === i - 1 ? at : q)),
            )
          }
          onRemove={(i) =>
            onBend(
              sc,
              inner.filter((_, k) => k !== i - 1),
            )
          }
        />
      );
    }
  }
  return (
    <Group listening={pickable}>
      {lines}
      {handles}
      {showPower &&
        views.map((v) => {
          if (props.hidden?.has(v.device.id)) return null;
          // kontakt bez připojení není chyba (může patřit do EZS), značku má až připojený
          const st = linkStatus(p, v.device.id, (id) => byId.get(id)?.item ?? null);
          if (
            !isPowered(v.item) &&
            !isExtraLowVoltage(v.item) &&
            !(isContact(v.item) && st !== 'none')
          )
            return null;
          const c = statusPoint(v);
          const label = props.labels.get(v.device.id);
          const S = v.size;
          const r = Math.max(px(4), S * 0.12);
          return (
            <Fragment key={v.device.id}>
              <Circle
                x={c.x}
                y={c.y}
                radius={r}
                fill={STATUS[st]}
                stroke="#fff"
                strokeWidth={r * 0.35}
                listening={false}
                data-testid={`link-status-${st}`}
              />
              {props.showLabels && label && (
                <PlanLabel
                  text={label}
                  origin={v.pose}
                  place={labelPlace(v, px)}
                  color={hot.has(v.device.id) ? HIGHLIGHT : labelColor(v)}
                  testId="circuit-label"
                />
              )}
            </Fragment>
          );
        })}
    </Group>
  );
});
