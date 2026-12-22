import { KEY_ACTIONS, type KeyAction } from '@ed/core';
import { z } from 'zod';
import bathroom from '../data/room-templates/bathroom.json';
import bedroom from '../data/room-templates/bedroom.json';
import childRoom from '../data/room-templates/child-room.json';
import hall from '../data/room-templates/hall.json';
import livingKitchen from '../data/room-templates/living-kitchen.json';
import technical from '../data/room-templates/technical.json';

/**
 * Šablony místností pro KNX: které role v místnosti čekáme a co mají dělat klávesy. Šablona nic
 * nekreslí, jen se páruje s osazenými přístroji. Texty (názvy šablon a rolí) jsou v překladech,
 * v souboru jsou jen jazykově neutrální identifikátory. Popis formátu: docs/knx-sablony.md.
 */

export const ROOM_TEMPLATE_SCHEMA_VERSION = 1;
export const TEMPLATE_VARIANTS = ['basic', 'comfort'] as const;
export type TemplateVariant = (typeof TEMPLATE_VARIANTS)[number];
export const SLOT_KINDS = ['light', 'blind', 'contact', 'motion', 'button'] as const;
export type SlotKind = (typeof SLOT_KINDS)[number];

const ident = z.string().regex(/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/, 'Identifikátor bez diakritiky');
const ROOM_TYPES = [
  'room',
  'living-kitchen',
  'kitchen',
  'bedroom',
  'bathroom',
  'wc',
  'hall',
  'storage',
  'technical',
  'garage',
  'outdoor',
  'other',
] as const;

const slotSchema = z.strictObject({
  /** Role v místnosti (`light.main`); podle ní se hledá překlad i volba uživatele. */
  id: ident,
  kind: z.enum(SLOT_KINDS),
  /** `one` = právě jeden přístroj (při více se ptá), `all` = všechny zbylé toho druhu. */
  take: z.enum(['one', 'all']).default('one'),
  /** Chybějící povinný přístroj se hlásí jako upozornění, nepovinný jako informace. */
  required: z.boolean().default(false),
  when: z
    .strictObject({
      dimmable: z.boolean().optional(),
      cct: z.boolean().optional(),
      minKeys: z.number().int().min(1).max(8).optional(),
    })
    .default({}),
});
export type TemplateSlot = z.infer<typeof slotSchema>;

const keySchema = z.strictObject({
  button: ident,
  key: z.number().int().min(1).max(8),
  press: z.enum(['short', 'long']),
  action: z.enum(KEY_ACTIONS).exclude(['scene']),
  slot: ident,
});
export type TemplateKey = z.infer<typeof keySchema>;

/** Povely, které dávají smysl pro druh slotu. */
const SLOT_ACTIONS: Partial<Record<SlotKind, readonly KeyAction[]>> = {
  light: ['toggle', 'on', 'off', 'brighter', 'darker'],
  blind: ['up', 'down', 'stepUp', 'stepDown'],
};

const variantSchema = z
  .strictObject({
    slots: z.array(slotSchema).min(1),
    keys: z.array(keySchema).default([]),
    /** Vazby bez klávesy: čidlo pohybu spíná světlo. */
    links: z.array(z.strictObject({ from: ident, to: ident })).default([]),
  })
  .superRefine((v, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    const slots = new Map(v.slots.map((s) => [s.id, s]));
    if (slots.size < v.slots.length) issue(['slots'], 'Slot je v šabloně dvakrát.');
    const presses = new Set<string>();
    v.keys.forEach((k, i) => {
      if (slots.get(k.button)?.kind !== 'button' || slots.get(k.button)?.take !== 'one')
        issue(['keys', i, 'button'], `Slot ${k.button} není jedno tlačítko.`);
      const target = slots.get(k.slot);
      if (!target || target.take !== 'one' || !SLOT_ACTIONS[target.kind]?.includes(k.action))
        issue(['keys', i, 'slot'], `Povel ${k.action} nejde použít pro slot ${k.slot}.`);
      const press = `${k.button}#${k.key}#${k.press}`;
      if (presses.has(press)) issue(['keys', i], 'Stisk klávesy je přiřazený dvakrát.');
      presses.add(press);
    });
    v.links.forEach((l, i) => {
      const to = slots.get(l.to);
      if (slots.get(l.from)?.kind !== 'motion' || to?.kind !== 'light' || to.take !== 'one')
        issue(['links', i], 'Vazba bez klávesy vede z čidla pohybu na jedno světlo.');
    });
  });
export type TemplateVariantData = z.infer<typeof variantSchema>;

export const roomTemplateSchema = z.strictObject({
  schemaVersion: z.literal(ROOM_TEMPLATE_SCHEMA_VERSION),
  id: ident,
  /** Typy místností, kterým šablona patří bez ptaní. */
  roomTypes: z.array(z.enum(ROOM_TYPES)),
  /** Typy místností, pro které se šablona jen nabízí k výběru. */
  suggestFor: z.array(z.enum(ROOM_TYPES)).default([]),
  variants: z.strictObject({ basic: variantSchema, comfort: variantSchema }),
});
export type RoomTemplate = z.infer<typeof roomTemplateSchema>;

export const ROOM_TEMPLATES: readonly RoomTemplate[] = [
  bedroom,
  childRoom,
  livingKitchen,
  bathroom,
  hall,
  technical,
].map((t) => roomTemplateSchema.parse(t));
