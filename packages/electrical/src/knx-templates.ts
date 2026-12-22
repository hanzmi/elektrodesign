import type {
  CatalogItem,
  RoomTemplate,
  SlotKind,
  TemplateSlot,
  TemplateVariant,
} from '@ed/catalog';
import {
  type ControlFunction,
  type ControlLink,
  type Id,
  type KeyAction,
  type KeyBinding,
  type Project,
  type Room,
  CommandError,
} from '@ed/core';
import { keyFunctions } from './connection-commands';
import type { KnxElement, KnxIndex } from './knx-elements';
import { deviceInfos } from './proposal';

/**
 * Párování šablon místností s osazenými přístroji. Nic nedokresluje: chybějící přístroj ohlásí
 * a při více možnostech vrátí výběr. Klávesa, která už nějakou vazbu má, zůstane celá beze změny.
 */

export interface RoomRequest {
  roomId: Id;
  /** Bez šablony se použije ta, která patří typu místnosti. */
  templateId?: string;
  variant: TemplateVariant;
  /** Volby uživatele: slot → klíč přístroje, null = slot vynechat. */
  choices?: Record<string, string | null>;
}

export type SlotStatus =
  | 'matched'
  /** V místnosti není vhodný přístroj. */
  | 'missing'
  /** Vhodných je víc, vybírá uživatel. */
  | 'ambiguous'
  /** Rozhodne se až po výběru v předchozím slotu stejného druhu. */
  | 'waiting'
  /** Uživatel slot vynechal. */
  | 'omitted';

export interface SlotOption {
  key: string;
  deviceId: Id;
}

export interface SlotMatch {
  slotId: string;
  kind: SlotKind;
  required: boolean;
  status: SlotStatus;
  matched: SlotOption[];
  /** Možnosti k výběru (jen `ambiguous`). */
  options: SlotOption[];
}

export type UnmatchedReason =
  /** Šablona pro přístroj nemá slot, nebo je už obsazený. */
  | 'noSlot'
  /** Katalog u tlačítka nezná počet kláves. */
  | 'keysUnknown';

export interface RoomMatch {
  roomId: Id;
  variant: TemplateVariant;
  /** Použitá šablona; null = pro typ místnosti není jednoznačná (`templateOptions`) nebo žádná. */
  templateId: string | null;
  templateOptions: string[];
  slots: SlotMatch[];
  unmatched: (SlotOption & { kind: SlotKind; reason: UnmatchedReason })[];
}

export interface TemplateConflict {
  code:
    /** Klávesa už má jinou vazbu. */
    | 'keyTaken'
    /** Tlačítko nemá tolik kláves. */
    | 'keyOutOfRange'
    /** Přístroj povel neumí (stmívání na spínacím kanálu). */
    | 'notSupported'
    /** Zamčený ovladač. */
    | 'controllerLocked';
  roomId: Id;
  controllerId: Id;
  key: number;
  long: boolean;
  action: KeyAction;
  slotId: string;
}

interface PlannedLink {
  roomId: Id;
  controllerId: Id;
  element: KnxElement;
  function: ControlFunction;
  binding: KeyBinding | null;
}

export interface RoomsMatch {
  rooms: RoomMatch[];
  links: PlannedLink[];
  conflicts: TemplateConflict[];
  /** Funkce spárované se šablonami (pro skupinové adresy). */
  elementKeys: Set<string>;
}

/** Šablona podle typu místnosti: jednoznačná, nebo seznam k výběru. */
export function templatesForRoom(
  room: Pick<Room, 'type'>,
  templates: readonly RoomTemplate[],
): { templateId: string | null; options: string[] } {
  const own = templates.filter((t) => t.roomTypes.includes(room.type));
  if (own.length === 1) return { templateId: own[0]!.id, options: [] };
  const offered = own.length > 1 ? own : templates.filter((t) => t.suggestFor.includes(room.type));
  return { templateId: null, options: offered.map((t) => t.id) };
}

interface Candidate extends SlotOption {
  kind: SlotKind;
  element?: KnxElement;
  /** Počet kláves tlačítka; null = katalog ho nezná. */
  keys?: number | null;
}

const hasRole = (e: KnxElement | undefined, role: string) =>
  !!e?.roles.some((r) => r.role === role);

function fits(slot: TemplateSlot, c: Candidate): boolean {
  if (slot.kind !== c.kind) return false;
  const { dimmable, cct, minKeys } = slot.when;
  if (dimmable !== undefined && hasRole(c.element, 'light.dim') !== dimmable) return false;
  if (cct !== undefined && c.element?.cct !== cct) return false;
  return c.kind !== 'button' || (c.keys != null && c.keys >= (minKeys ?? 1));
}

function matchSlots(
  slots: readonly TemplateSlot[],
  candidates: readonly Candidate[],
  choices: Record<string, string | null>,
): { matches: SlotMatch[]; bySlot: Map<string, Candidate[]> } {
  const chosen = new Map<string, Candidate>();
  for (const [slotId, key] of Object.entries(choices)) {
    const slot = slots.find((s) => s.id === slotId);
    if (!slot) throw new CommandError(`Šablona nemá slot ${slotId}.`);
    if (key === null) continue;
    const c = candidates.find((x) => x.key === key && fits(slot, x));
    if (!c || slot.take !== 'one')
      throw new CommandError(`Přístroj ${key} nejde použít pro slot ${slotId}.`);
    if ([...chosen.values()].includes(c))
      throw new CommandError(`Přístroj ${key} je vybraný pro dva sloty.`);
    chosen.set(slotId, c);
  }
  const taken = new Set(chosen.values());
  const undecided = new Set<SlotKind>();
  const bySlot = new Map<string, Candidate[]>();
  const option = ({ key, deviceId }: Candidate): SlotOption => ({ key, deviceId });
  const matches = slots.map((slot): SlotMatch => {
    const base = { slotId: slot.id, kind: slot.kind, required: slot.required };
    const none = { matched: [], options: [] };
    if (choices[slot.id] === null) return { ...base, ...none, status: 'omitted' };
    const pick = chosen.get(slot.id);
    const list = pick ? [pick] : candidates.filter((c) => !taken.has(c) && fits(slot, c));
    if (list.length === 0) return { ...base, ...none, status: 'missing' };
    if (!pick && undecided.has(slot.kind)) return { ...base, ...none, status: 'waiting' };
    if (slot.take === 'one' && list.length > 1) {
      undecided.add(slot.kind);
      return { ...base, matched: [], options: list.map(option), status: 'ambiguous' };
    }
    for (const c of list) taken.add(c);
    bySlot.set(slot.id, list);
    return { ...base, matched: list.map(option), options: [], status: 'matched' };
  });
  return { matches, bySlot };
}

export function matchRooms(
  p: Project,
  requests: readonly RoomRequest[],
  index: KnxIndex,
  opts: { itemOf: (code: string) => CatalogItem | null; templates: readonly RoomTemplate[] },
): RoomsMatch {
  const out: RoomsMatch = { rooms: [], links: [], conflicts: [], elementKeys: new Set() };
  if (requests.length === 0) return out;
  const infos = deviceInfos(p, opts.itemOf);
  const byRoom = new Map<Id, Candidate[]>();
  const add = (c: Candidate) => {
    const roomId = infos.get(c.deviceId)?.roomId;
    if (roomId) byRoom.set(roomId, [...(byRoom.get(roomId) ?? []), c]);
  };
  for (const element of index.elements)
    add({ key: element.key, deviceId: element.deviceId, kind: element.kind, element });
  for (const i of infos.values())
    if (i.item?.category === 'knxPushbutton')
      add({
        key: `d:${i.id}`,
        deviceId: i.id,
        kind: 'button',
        keys: i.item.knx?.channels ?? null,
      });

  const linksOf = new Map<Id, ControlLink[]>();
  for (const l of Object.values(p.controlLinks))
    linksOf.set(l.controllerId, [...(linksOf.get(l.controllerId) ?? []), l]);

  const seen = new Set<Id>();
  for (const r of requests) {
    const room = p.rooms[r.roomId];
    if (!room) throw new CommandError(`Místnost ${r.roomId} neexistuje.`);
    if (seen.has(room.id)) throw new CommandError(`Místnost ${room.name} je zadaná dvakrát.`);
    seen.add(room.id);
    const auto = templatesForRoom(room, opts.templates);
    const templateId = r.templateId ?? auto.templateId;
    const template = opts.templates.find((t) => t.id === templateId);
    if (r.templateId !== undefined && !template)
      throw new CommandError(`Šablona ${r.templateId} neexistuje.`);
    if (!template) {
      out.rooms.push({
        roomId: room.id,
        variant: r.variant,
        templateId: null,
        templateOptions: auto.options,
        slots: [],
        unmatched: [],
      });
      continue;
    }
    const candidates = (byRoom.get(room.id) ?? []).sort((a, b) => {
      const x = infos.get(a.deviceId)!;
      const y = infos.get(b.deviceId)!;
      return x.y - y.y || x.x - y.x || (a.key < b.key ? -1 : 1);
    });
    const variant = template.variants[r.variant];
    const { matches, bySlot } = matchSlots(variant.slots, candidates, r.choices ?? {});
    // nabídnutý přístroj ještě není nespárovaný, čeká na výběr
    const used = new Set(matches.flatMap((m) => [...m.matched, ...m.options].map((o) => o.key)));
    out.rooms.push({
      roomId: room.id,
      variant: r.variant,
      templateId: template.id,
      templateOptions: [],
      slots: matches,
      unmatched: candidates
        .filter((c) => !used.has(c.key))
        .map((c) => ({
          key: c.key,
          deviceId: c.deviceId,
          kind: c.kind,
          reason: c.kind === 'button' && c.keys === null ? 'keysUnknown' : 'noSlot',
        })),
    });
    for (const list of bySlot.values())
      for (const c of list) if (c.element) out.elementKeys.add(c.element.key);

    for (const k of variant.keys) {
      const button = bySlot.get(k.button)?.[0];
      const element = bySlot.get(k.slot)?.[0]?.element;
      if (!button || !element) continue;
      const long = k.press === 'long';
      const conflict = (code: TemplateConflict['code']) =>
        out.conflicts.push({
          code,
          roomId: room.id,
          controllerId: button.deviceId,
          key: k.key,
          long,
          action: k.action,
          slotId: k.slot,
        });
      const own = (linksOf.get(button.deviceId) ?? []).filter((l) => l.binding?.key === k.key);
      const same = own.find(
        (l) =>
          l.binding!.long === long &&
          l.binding!.action === k.action &&
          index.elementOf(l.target)?.key === element.key,
      );
      if (same) continue;
      if (k.key > button.keys!) conflict('keyOutOfRange');
      else if (own.length > 0) conflict('keyTaken');
      else if (p.devices[button.deviceId]!.locked) conflict('controllerLocked');
      else if ((k.action === 'brighter' || k.action === 'darker') && !hasRole(element, 'light.dim'))
        conflict('notSupported');
      else
        out.links.push({
          roomId: room.id,
          controllerId: button.deviceId,
          element,
          function: keyFunctions[k.action],
          binding: { key: k.key, long, action: k.action },
        });
    }
    for (const l of variant.links) {
      const element = bySlot.get(l.to)?.[0]?.element;
      if (!element) continue;
      for (const sensor of bySlot.get(l.from) ?? []) {
        const has = (linksOf.get(sensor.deviceId) ?? []).some(
          (x) => index.elementOf(x.target)?.key === element.key,
        );
        if (has || p.devices[sensor.deviceId]!.locked) continue;
        out.links.push({
          roomId: room.id,
          controllerId: sensor.deviceId,
          element,
          function: 'switch',
          binding: null,
        });
      }
    }
  }
  return out;
}
