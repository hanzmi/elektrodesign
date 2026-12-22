import { z } from 'zod';
import { ROOM_TEMPLATES, TEMPLATE_VARIANTS, type CatalogItem } from '@ed/catalog';
import { type Id, type Project, createUlidGenerator, execute } from '@ed/core';
import {
  type KnxPlan,
  type RoutingOptions,
  collectFindings,
  knxPlanCommands,
  planKnx,
  selectedKnxItems,
  templatesForRoom,
} from '@ed/electrical';
import { parseProject } from '@ed/io';
import type { Proposal } from './mcpData';
import { knxTexts, slotName, templateName } from './knxText';
import cs from './locales/cs.json';

/**
 * Šablony místností přes MCP. Odpověď začíná souhrnem, podrobnosti jsou jeden stránkovaný
 * seznam: nejdřív to, o čem rozhoduje uživatel, pak konflikty a nakonec navržené položky.
 */
export const KNX_PAGE = 25;
const offset = z.int().nonnegative().default(0);

export interface KnxDetail {
  type:
    | 'choice'
    | 'conflict'
    | 'missing'
    | 'unmatched'
    | 'noAddress'
    | 'controlLink'
    | 'groupAddress'
    | 'busAddress';
  text: string;
  [key: string]: unknown;
}

export function page<T>(list: readonly T[], from: number) {
  const next = from + KNX_PAGE;
  return {
    total: list.length,
    details: list.slice(from, next),
    nextOffset: next < list.length ? next : null,
  };
}

export function listRoomTemplates(p: Project, args: unknown) {
  const input = z.strictObject({ templateId: z.string().optional(), offset }).parse(args);
  if (input.templateId !== undefined) {
    const t = ROOM_TEMPLATES.find((x) => x.id === input.templateId);
    if (!t) throw Error('Šablona ' + input.templateId + ' neexistuje.');
    return {
      id: t.id,
      name: templateName(t.id),
      variants: Object.fromEntries(
        TEMPLATE_VARIANTS.map((v) => [
          v,
          {
            slots: t.variants[v].slots.map((s) => ({
              id: s.id,
              name: slotName(s.id),
              kind: s.kind,
              take: s.take,
              required: s.required,
              when: s.when,
            })),
            keys: t.variants[v].keys.map(
              (k) => `${k.button} ${k.key} ${k.press}: ${k.action} → ${k.slot}`,
            ),
            links: t.variants[v].links.map((l) => `${l.from} → ${l.to}`),
          },
        ]),
      ),
    };
  }
  const { roomName } = knxTexts(p, () => null);
  const rooms = Object.values(p.rooms)
    .map((r) => {
      const { templateId, options } = templatesForRoom(r, ROOM_TEMPLATES);
      return { roomId: r.id, room: roomName(r.id), type: r.type, templateId, options };
    })
    .sort((a, b) => a.room.localeCompare(b.room, 'cs', { numeric: true }));
  const { total, details, nextOffset } = page(rooms, input.offset);
  return {
    templates: ROOM_TEMPLATES.map((t) => ({
      id: t.id,
      name: templateName(t.id),
      roomTypes: t.roomTypes,
      variants: TEMPLATE_VARIANTS,
    })),
    totalRooms: total,
    rooms: details,
    nextOffset,
  };
}

const roomSchema = z.strictObject({
  roomId: z.string(),
  templateId: z.string().optional(),
  variant: z.enum(TEMPLATE_VARIANTS).optional(),
  choices: z.record(z.string(), z.string().nullable()).optional(),
});
const requestSchema = z.strictObject({
  rooms: z.array(roomSchema).min(1).max(100).optional(),
  variant: z.enum(TEMPLATE_VARIANTS).default('basic'),
  groupAddresses: z.enum(['matched', 'all', 'none']).default('matched'),
  busAddresses: z.boolean().default(false),
  partial: z.boolean().default(false),
  offset,
});

/** Vše, co návrh zjistil, v pořadí důležitosti. */
function planDetails(
  p: Project,
  plan: KnxPlan,
  itemOf: (code: string) => CatalogItem | null,
): KnxDetail[] {
  const { deviceName, optionName, roomName, itemText, conflictText } = knxTexts(p, itemOf);
  const out: KnxDetail[] = [];
  for (const r of plan.rooms) {
    const room = roomName(r.roomId);
    if (r.templateId === null && r.templateOptions.length > 0)
      out.push({
        type: 'choice',
        text: `${room}: vyber šablonu (templateId)`,
        roomId: r.roomId,
        templateOptions: r.templateOptions,
      });
    for (const s of r.slots)
      if (s.status === 'ambiguous')
        out.push({
          type: 'choice',
          text: `${room}: vyber přístroj pro ${slotName(s.slotId)} (choices)`,
          roomId: r.roomId,
          slotId: s.slotId,
          options: s.options.map((o) => ({ key: o.key, name: optionName(o.deviceId) })),
        });
  }
  for (const c of plan.conflicts)
    out.push({ type: 'conflict', code: c.code, text: conflictText(c), roomId: c.roomId });
  for (const r of plan.rooms) {
    for (const s of r.slots)
      if (s.status === 'missing')
        out.push({
          type: 'missing',
          text: `${roomName(r.roomId)}: ${slotName(s.slotId)}`,
          roomId: r.roomId,
          slotId: s.slotId,
          required: s.required,
        });
    for (const u of r.unmatched)
      out.push({
        type: 'unmatched',
        text: `${roomName(r.roomId)}: ${deviceName(u.deviceId)} – ${cs.knxTemplate.unmatched[u.reason]}`,
        roomId: r.roomId,
        deviceId: u.deviceId,
      });
  }
  for (const s of plan.skipped)
    out.push({
      type: 'noAddress',
      text: `${deviceName(s.deviceId)}: ${cs.knxTemplate.skipped[s.reason]}`,
      deviceId: s.deviceId,
    });
  for (const i of plan.items)
    out.push({
      type: i.kind === 'busLine' || i.kind === 'busMember' ? 'busAddress' : i.kind,
      text: itemText(i),
    });
  return out;
}

export interface KnxPreview {
  /** Odpověď klientovi; bez `proposal` nic nečeká na potvrzení. */
  data: Record<string, unknown>;
  details: KnxDetail[];
  proposal: Proposal | null;
}

export function previewRoomTemplates(
  p: Project,
  args: unknown,
  opts: Pick<RoutingOptions, 'itemOf' | 'profile'>,
): KnxPreview {
  const input = requestSchema.parse(args);
  const rooms = (
    input.rooms ?? Object.values(p.rooms).map((r): z.infer<typeof roomSchema> => ({ roomId: r.id }))
  ).map((r) => ({
    roomId: r.roomId as Id,
    variant: r.variant ?? input.variant,
    ...(r.templateId !== undefined ? { templateId: r.templateId } : {}),
    ...(r.choices ? { choices: r.choices } : {}),
  }));
  const ids = createUlidGenerator();
  const plan = planKnx(
    p,
    { rooms, groupAddresses: input.groupAddresses, busAddresses: input.busAddresses },
    { itemOf: opts.itemOf, ids, templates: ROOM_TEMPLATES },
  );
  const details = planDetails(p, plan, opts.itemOf);
  const count = (type: KnxDetail['type']) => details.filter((d) => d.type === type).length;
  const summary: Record<string, unknown> = {
    rooms: plan.rooms.filter((r) => r.templateId !== null).length,
    controlLinks: count('controlLink'),
    groupAddresses: count('groupAddress'),
    busAddresses: count('busAddress'),
    choices: count('choice'),
    conflicts: count('conflict'),
    missing: count('missing'),
    unmatched: count('unmatched'),
    noAddress: count('noAddress'),
  };
  const commands = knxPlanCommands(plan);
  const answer = (status: string, extra: object = {}) => ({
    data: { status, summary, ...extra, ...page(details, input.offset) },
    details,
    proposal: null,
  });
  if (count('choice') > 0 && !input.partial)
    return answer('needsChoice', {
      hint: 'Zeptej se uživatele a pošli rooms s templateId nebo choices {slotId: key, null = vynechat}. partial: true navrhne jen jednoznačné.',
    });
  if (commands.length === 0) return answer('nothingToDo');

  // dávka se ověří celá předem, stejně jako u ostatních návrhů
  let state = p;
  for (const c of commands) state = execute(state, c, { ids, actor: 'user' }).state;
  parseProject(state);
  const codes = (project: Project) => {
    const out: Record<string, number> = {};
    for (const f of collectFindings(project, opts)) out[f.code] = (out[f.code] ?? 0) + 1;
    return out;
  };
  const before = codes(p);
  const after = codes(state);
  summary['findingsChange'] = Object.fromEntries(
    [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .map((c) => [c, (after[c] ?? 0) - (before[c] ?? 0)] as const)
      .filter(([, n]) => n !== 0),
  );
  const proposalId = crypto.randomUUID();
  const { itemText } = knxTexts(p, opts.itemOf);
  return {
    data: { proposalId, status: 'pending', summary, ...page(details, input.offset) },
    details,
    proposal: {
      proposalId,
      project: p,
      commands,
      generated: [],
      impact: summary,
      lines: [
        ...new Set(
          details
            .filter((d) => ['choice', 'conflict', 'missing', 'unmatched'].includes(d.type))
            .map((d) => d.text),
        ),
      ],
      items: plan.items.map((i) => ({ key: i.key, text: itemText(i) })),
      select: (excluded) => ({
        commands: knxPlanCommands(plan, excluded),
        count: selectedKnxItems(plan, excluded).length,
      }),
    },
  };
}
