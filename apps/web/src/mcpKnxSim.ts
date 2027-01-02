import type { CatalogItem } from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import { type KnxSimEvent, isMotionSensor, knxSimulator } from '@ed/electrical';
import type { z } from 'zod';
import { knxSimTexts, simAssumptions, simIssue } from './knxSim';
import type { features } from './mcpFeatures';
import { controlledRoom, knxBlinds, knxControl, roomSceneOf } from './twinLight';

/** Odpověď nástroje simulate_knx: stejné texty jako v aplikaci a strojový stav. */
export function simulation(
  p: Project,
  itemOf: (code: string) => CatalogItem | null,
  input: z.output<(typeof features)['simulate_knx']['schema']>,
) {
  // schéma nástroje ID ověřuje, jen je nerozlišuje typem
  const args = input as { events: KnxSimEvent[]; withoutStatus: Id[] };
  const sim = knxSimulator(p, { itemOf, withoutStatus: args.withoutStatus });
  const text = knxSimTexts(p, itemOf);
  const info = {
    simulation: true,
    links: sim.links.map((l) => ({
      linkId: l.id,
      deviceId: l.controllerId,
      device: text.deviceName(l.controllerId),
      control: text.linkText(l),
      sensor: isMotionSensor(itemOf(p.devices[l.controllerId]?.catalogCode ?? '')),
    })),
    schedules: Object.values(p.knxFunctions)
      .filter((f) => f.kind === 'schedule')
      .map((f) => ({ functionId: f.id, name: f.name })),
    assumptions: simAssumptions,
  };
  if (args.events.length === 0) return info;
  let state = sim.start();
  const steps = args.events.map((event) => {
    const r = sim.step(state, event);
    state = r.state;
    return {
      event: text.event(sim, event),
      telegrams: r.step.telegrams.map((x) => text.telegram(sim, x)),
      issues: r.step.issues.map((code) => ({ code, text: simIssue(code) })),
    };
  });
  const scenes = Object.values(p.rooms).flatMap((r) => {
    const scene = roomSceneOf(p, r.id, itemOf);
    return scene?.lights.length ? [{ roomId: r.id, scene }] : [];
  });
  return {
    simulation: true,
    steps,
    state: sim.index.elements.flatMap((e) => {
      const s = state.elements[e.key];
      return s
        ? [{ deviceId: e.deviceId, output: text.place(e.target), text: text.state(s, e), ...s }]
        : [];
    }),
    /** Světlo v místnostech po poslední události; jas světel mimo KNX zůstává 100 %. */
    rooms: scenes.map(({ roomId, scene }) => {
      const r = controlledRoom(scene, knxControl(sim, state, scene, { levels: {}, mix: {} }));
      return {
        ...{ roomId, averageLux: r.avg, watts: r.watts, lumens: r.flux },
        lights: scene.lights.map((l) => {
          const { ratio, watts, limited } = r.output.get(l.d.id)!;
          return { deviceId: l.d.id, outputPct: ratio * 100, watts, limited };
        }),
      };
    }),
    /** Spuštění žaluzií u oken, 0 = nahoře, 100 = dole, null = poloha není známá. */
    blinds: knxBlinds(p, sim, state),
    assumptions: simAssumptions,
  };
}
