import {
  CommandError,
  type EarthJointSetting,
  type Id,
  type Project,
  clampMark,
  defineCommand,
  draftState,
  isId,
  putEarthJoint,
} from '@ed/core';
import { z } from 'zod';
import { earthingNetwork, jointState } from './earthing-network';
import { earthLaps, lapBearer } from './earthing-runs';

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const mark = z.string().regex(/^[A-Z]{1,2}$/);
const mm = z.number().min(0).max(10_000);
const jointOf = (p: Project, nodeId: Id) => {
  const j = earthingNetwork(p).joints.find((x) => x.nodeId === nodeId);
  if (!j) throw new CommandError('Na tomto místě spoj není.');
  return j;
};

const input = z.strictObject({
  nodeId: id,
  /** joint = jen tento spoj, detail = všechny spoje se stejným provedením. */
  scope: z.enum(['joint', 'detail']).optional(),
  lapMm: mm.optional(),
  /** Nová osa svorky od začátku přesahu; null polohu zruší. */
  axes: z.record(mark, mm.nullable()).optional(),
  /** false = svorka v nákresu není osazená, true = vrátí ji. */
  fitted: z.record(mark, z.boolean()).optional(),
  /** Rozdíl přesahu ponese druhý vodič podélného spoje; délka prvního zůstane. */
  other: z.literal(true).optional(),
  /** Vrátí přesah i polohy podle provedení. */
  reset: z.literal(true).optional(),
  /** Dvě samostatné svorky; se známým přesahem v jeho čtvrtinách. */
  pair: z.literal(true).optional(),
});
export type SetEarthClamps = z.infer<typeof input>;

/**
 * Přesah a polohy svorek ve spoji. Prodloužení přesahu prodlouží díl, který ho nese; je-li zamčený,
 * příkaz se odmítne a změnu může převzít druhý vodič.
 */
export const setEarthClamps = defineCommand<SetEarthClamps>(
  'earthing.setClamps',
  (d, { nodeId, scope = 'joint', lapMm, axes, fitted, other, reset, pair }) => {
    const before = draftState(d);
    const j = jointOf(before, nodeId);
    const work = d.earthwork;
    const detail = work?.details.find((x) => x.id === j.detail?.id);
    if (!work || !detail) throw new CommandError('Nejdřív vyberte provedení spoje.');
    if (!detail.clamp && (axes || fitted || pair))
      throw new CommandError('Provedení nemá zadanou svorku.');
    const old: EarthJointSetting = work.joints[nodeId] ?? { detailId: null, split: false };
    const next: EarthJointSetting = { ...old, clamps: { ...old.clamps } };
    // ručně upravený spoj už návrh dělení nesmí měnit
    delete next.auto;

    const marks = new Set(
      Array.from({ length: Math.max(detail.clamp?.count ?? 0, pair ? 2 : 0) }, (_, i) =>
        clampMark(i),
      ),
    );
    for (const k of [...Object.keys(axes ?? {}), ...Object.keys(fitted ?? {})])
      if (!marks.has(k)) throw new CommandError(`Svorka ${k} v tomto spoji není.`);

    if (reset) {
      delete next.lapMm;
      delete next.otherMm;
      delete next.clamps;
    }
    if (other) {
      if (j.kind !== 'splice' || scope === 'detail' || lapMm === undefined)
        throw new CommandError('Druhý vodič může změnu převzít jen u jednoho podélného spoje.');
      next.otherMm = (next.otherMm ?? 0) + lapMm - (j.detail!.lapMm ?? 0);
      if (Math.abs(next.otherMm) < 1e-6) delete next.otherMm;
    }
    if (pair) {
      detail.clamp!.count = 2;
      const lap = lapMm ?? detail.lapMm;
      detail.axesMm = lap ? [lap / 4, (lap * 3) / 4] : [null, null];
    }
    if (scope === 'detail') {
      if (lapMm !== undefined) {
        detail.lapMm = lapMm;
        delete next.lapMm;
      }
      if (axes) {
        const list = Array.from(marks, (_, i) => detail.axesMm?.[i] ?? null);
        for (const [k, v] of Object.entries(axes)) {
          list[[...marks].indexOf(k)] = v;
          if (next.clamps?.[k]) delete next.clamps[k].axisMm;
        }
        detail.axesMm = list;
      }
    } else {
      if (lapMm !== undefined) next.lapMm = lapMm;
      for (const [k, axisMm] of Object.entries(axes ?? {}))
        next.clamps![k] = { ...next.clamps![k], axisMm };
    }
    // osazení je vždy věc jednoho spoje
    for (const [k, on] of Object.entries(fitted ?? {})) {
      const rest = { ...next.clamps![k] };
      delete rest.off;
      next.clamps![k] = on ? rest : { ...rest, off: true };
    }
    for (const [k, x] of Object.entries(next.clamps ?? {}))
      if (x.axisMm === undefined && !x.off) delete next.clamps![k];
    if (!Object.keys(next.clamps ?? {}).length) delete next.clamps;
    putEarthJoint(work, nodeId, next);

    // přesah nesmí potichu prodloužit ani zkrátit zamčený vodič
    const [was, now] = [earthLaps(before), earthLaps(draftState(d))];
    for (const e of new Set([...was.keys(), ...now.keys()])) {
      const by = (now.get(e) ?? 0) - (was.get(e) ?? 0);
      if (Math.abs(by) < 1e-6 || !d.routeEdges[e]?.locked) continue;
      const { label } = d.routes[d.routeEdges[e].routeId]!;
      throw new CommandError(
        `Vodič ${label} je zamčený a jeho délka by se změnila o ${Math.abs(by).toLocaleString('cs-CZ')} mm.` +
          (lapBearer(before, nodeId).otherId ? ' Změnu může převzít druhý vodič.' : ''),
      );
    }
  },
  input,
);

/** Zapíše kontrolu spoje s jeho dnešním stavem; pozdější změna spoj označí. on null zápis zruší. */
export const checkEarthJoint = defineCommand<{
  nodeId: Id;
  on: string | null;
  by?: string | undefined;
}>(
  'earthing.checkJoint',
  (d, { nodeId, on, by = '' }) => {
    const j = jointOf(draftState(d), nodeId);
    const work = d.earthwork;
    if (!work || !j.detail) throw new CommandError('Nejdřív vyberte provedení spoje.');
    const rest = { detailId: null, split: false, ...work.joints[nodeId] };
    delete rest.checked;
    if (on && j.issues.some((k) => k !== 'stale'))
      throw new CommandError('Spoj má nevyřešené nálezy. Kontrolu zapište, až budou opravené.');
    putEarthJoint(work, nodeId, on ? { ...rest, checked: { on, by, state: jointState(j) } } : rest);
  },
  z.strictObject({
    nodeId: id,
    on: z.iso.date().nullable(),
    by: z.string().trim().max(120).optional(),
  }),
);
