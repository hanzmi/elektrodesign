import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { isBomKey } from './commands';
import { isId, type Id } from './ids';
import {
  PROCUREMENT_STEPS,
  costStatuses,
  isCompany,
  type CostItem,
  type CostSettings,
  type CostStatus,
  type ProcurementState,
} from './model';

/** Příkazy rozpočtu: koeficienty, nastavení řádků, nabídky a plnění. DPH v cenách určuje `CostSettings.mode`. */

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const key = z.string().max(500).refine(isBomKey, 'Neplatný klíč řádku výkazu');
const price = z.number().nonnegative().max(1e9);
const packQty = z.number().positive().max(1e6);
const pct = (max: number) => z.number().min(0).max(max).nullable().optional();
const day = z.iso.date();

/** Zapíše změny; null hodnotu smaže. */
function assign<T extends object>(
  target: T,
  changes: { [K in keyof T]?: T[K] | null | undefined },
) {
  for (const k of Object.keys(changes) as (keyof T)[]) {
    const value = changes[k];
    if (value === null) delete target[k];
    else if (value !== undefined) target[k] = value as T[keyof T];
  }
}

const requireCompany = (p: { costSettings?: CostSettings }) => {
  if (!isCompany(p)) throw new CommandError('Nabídky jsou jen v režimu firmy.');
};

type Nullable<T> = { [K in keyof T]?: T[K] | null | undefined };

export const updateCostSettings = defineCommand<Nullable<Omit<CostSettings, 'wastePct'>>>(
  'cost.updateSettings',
  (draft, changes) => assign((draft.costSettings ??= {}), changes),
  z.strictObject({
    mode: z.enum(['selfBuild', 'company']).optional(),
    materialMarkupPct: pct(1000),
    workMarkupPct: pct(1000),
    materialVatPct: pct(100),
    workVatPct: pct(100),
    reservePct: pct(100),
    workRateCzk: price.nullable().optional(),
  }),
);

export const setGroupWaste = defineCommand<{ group: string; pct: number | null }>(
  'cost.setGroupWaste',
  (draft, { group, pct }) => {
    if (!isBomKey(group + ':') || group === 'work')
      throw new CommandError('Neplatná skupina prořezu.');
    const settings = (draft.costSettings ??= {});
    const waste = { ...settings.wastePct };
    if (pct === null) delete waste[group];
    else waste[group] = pct;
    settings.wastePct = waste;
  },
  z.strictObject({ group: z.string().max(40), pct: z.number().min(0).max(100).nullable() }),
);

export const updateCostItem = defineCommand<{ key: string } & Nullable<CostItem>>(
  'cost.updateItem',
  (draft, { key, ...changes }) => {
    if (key.startsWith('work:') && (changes.wastePct || changes.packQty))
      throw new CommandError('Práce nemá prořez ani balení.');
    if (!key.startsWith('work:') && changes.minutes != null)
      throw new CommandError('Pracnost mají jen řádky práce.');
    if (changes.offerId) {
      requireCompany(draft);
      const offer = draft.offers[changes.offerId];
      if (!offer?.items.some((i) => i.key === key))
        throw new CommandError('Nabídka tuto položku neobsahuje.');
    }
    const item = { ...draft.costItems?.[key] };
    assign(item, changes);
    const items = (draft.costItems ??= {});
    if (Object.keys(item).length) items[key] = item;
    else delete items[key];
  },
  z.strictObject({
    key,
    salePriceCzk: price.nullable().optional(),
    wastePct: pct(100),
    packQty: packQty.nullable().optional(),
    offerId: id.nullable().optional(),
    minutes: z.number().nonnegative().max(1e5).nullable().optional(),
  }),
);

const pricesInput = z.strictObject({
  rows: z
    .array(z.strictObject({ key, price: price.nullable() }))
    .min(1)
    .max(5000)
    .refine((rows) => new Set(rows.map((r) => r.key)).size === rows.length, 'Položka je dvakrát'),
  date: day,
  source: z.string().trim().max(150),
});
/** Uloží vlastní ceny i s datem a zdrojem, celý ceník jedním krokem. Cena null se smaže. */
export const setPrices = defineCommand<z.infer<typeof pricesInput>>(
  'price.set',
  (draft, data) => {
    const parsed = pricesInput.safeParse(data);
    if (!parsed.success)
      throw new CommandError('Neplatný ceník: ' + parsed.error.issues[0]?.message);
    const { rows, date, source } = parsed.data;
    const prices = (draft.materialPricesCzk ??= {});
    const info = (draft.priceInfo ??= {});
    for (const { key, price } of rows)
      if (price === null) {
        delete prices[key];
        delete info[key];
      } else {
        prices[key] = price;
        info[key] = { date, source };
      }
  },
  pricesInput,
);

const moveInput = z.strictObject({ from: key, to: key });
/**
 * Převede ruční cenu na nový klíč řádku, když se změnil výrobek nebo jeho provedení. S cenou jde i její
 * původ a vlastní prořez, balení a prodejní cena. Cílová ruční cena se nepřepíše.
 */
export const movePrice = defineCommand<z.infer<typeof moveInput>>(
  'price.move',
  (draft, { from, to }) => {
    const value = draft.materialPricesCzk?.[from];
    if (value === undefined) throw new CommandError('Převáděná cena neexistuje.');
    if (from === to) throw new CommandError('Vyberte jinou položku.');
    if (draft.materialPricesCzk![to] !== undefined)
      throw new CommandError('Cílová položka už vlastní cenu má.');
    draft.materialPricesCzk![to] = value;
    delete draft.materialPricesCzk![from];
    const info = draft.priceInfo?.[from];
    if (info) {
      draft.priceInfo![to] = info;
      delete draft.priceInfo![from];
    }
    const item = draft.costItems?.[from];
    if (item && !draft.costItems![to]) {
      // nabídka patří k původnímu výrobku
      const rest = { ...item };
      delete rest.offerId;
      draft.costItems![to] = rest;
      delete draft.costItems![from];
    }
  },
  moveInput,
);

const offerFields = {
  supplier: z.string().trim().min(1).max(150),
  number: z.string().trim().min(1).max(80),
  date: day,
  validUntil: day.nullable(),
  items: z
    .array(
      z.strictObject({
        key,
        name: z.string().trim().min(1).max(500),
        priceCzk: price,
        packQty: packQty.optional(),
      }),
    )
    .min(1)
    .max(5000)
    .refine((rows) => new Set(rows.map((r) => r.key)).size === rows.length, 'Položka je dvakrát'),
};
const offerInput = z.strictObject({ id: id.optional(), ...offerFields });

/**
 * Bez `id` založí nabídku. Stejný dodavatel a číslo dostanou další verzi, starší verze zůstává.
 * S `id` opraví existující, pokud není zamčená.
 */
export const saveOffer = defineCommand<z.infer<typeof offerInput>>(
  'offer.save',
  (draft, data, ctx) => {
    requireCompany(draft);
    const parsed = offerInput.safeParse(data);
    if (!parsed.success)
      throw new CommandError('Neplatná nabídka: ' + parsed.error.issues[0]?.message);
    const { id: existing, items: rows, ...fields } = parsed.data;
    const items = rows.map(({ packQty, ...r }) => ({
      ...r,
      ...(packQty === undefined ? {} : { packQty }),
    }));
    if (fields.validUntil && fields.validUntil < fields.date)
      throw new CommandError('Platnost nabídky končí před jejím vystavením.');
    const norm = (s: string) => s.toLowerCase();
    const same = Object.values(draft.offers).filter(
      (o) =>
        o.id !== existing &&
        norm(o.supplier) === norm(fields.supplier) &&
        norm(o.number) === norm(fields.number),
    );
    if (!existing) {
      const newId = ctx.ids.next();
      draft.offers[newId] = {
        id: newId,
        origin: ctx.actor === 'automation' ? 'auto' : 'manual',
        locked: false,
        version: Math.max(0, ...same.map((o) => o.version)) + 1,
        ...fields,
        items,
      };
      return;
    }
    const offer = draft.offers[existing];
    if (!offer) throw new CommandError('Nabídka nenalezena.');
    if (offer.locked) throw new CommandError('Nabídka je zamčená. Uložte novou verzi.');
    if (same.some((o) => o.version === offer.version))
      throw new CommandError('Tato verze nabídky už existuje.');
    Object.assign(offer, fields, { items });
    // odebraná položka už cenu z nabídky mít nemůže
    release(draft, (k, offerId) => offerId === existing && !items.some((i) => i.key === k));
  },
  offerInput,
);

function release(
  draft: { costItems?: Record<string, CostItem> },
  drop: (key: string, offerId: Id) => boolean,
) {
  for (const [k, item] of Object.entries(draft.costItems ?? {})) {
    if (!item.offerId || !drop(k, item.offerId)) continue;
    delete item.offerId;
    if (!Object.keys(item).length) delete draft.costItems![k];
  }
}

export const removeOffer = defineCommand<{ id: Id }>(
  'offer.remove',
  (draft, { id }) => {
    const offer = draft.offers[id];
    if (!offer) throw new CommandError('Nabídka nenalezena.');
    if (offer.locked) throw new CommandError('Nabídka je zamčená.');
    delete draft.offers[id];
    release(draft, (_, offerId) => offerId === id);
  },
  z.strictObject({ id }),
);

export const setOfferLocked = defineCommand<{ id: Id; locked: boolean }>(
  'offer.setLocked',
  (draft, { id, locked }, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Zámek mění jen uživatel.');
    const offer = draft.offers[id];
    if (!offer) throw new CommandError('Nabídka nenalezena.');
    offer.locked = locked;
  },
  z.strictObject({ id, locked: z.boolean() }),
);

/** Kupovat podle nabídky: všechny její položky, nebo jen vyjmenované. Ruční ceny mají dál přednost. */
export const useOffer = defineCommand<{ offerId: Id; keys?: string[] | undefined }>(
  'offer.use',
  (draft, { offerId, keys }) => {
    requireCompany(draft);
    const offer = draft.offers[offerId];
    if (!offer) throw new CommandError('Nabídka nenalezena.');
    const offered = new Set(offer.items.map((i) => i.key));
    const items = (draft.costItems ??= {});
    for (const k of keys ?? offered) {
      if (!offered.has(k)) throw new CommandError('Nabídka neobsahuje položku ' + k);
      items[k] = { ...items[k], offerId };
    }
  },
  z.strictObject({ offerId: id, keys: z.array(key).min(1).max(5000).optional() }),
);

const qty = z.number().nonnegative().max(1e7).optional();
/** Plnění řádku výkazu v jedné místnosti; vynechaná množství se nemění. */
export const setProcurement = defineCommand<
  { key: string; roomId: string } & Nullable<ProcurementState>
>(
  'procurement.set',
  (draft, { key, roomId, ...changes }) => {
    const old = draft.procurement?.[key]?.[roomId];
    // místnost smazaná z výkresu si objednané množství podrží a jde opravit
    if (roomId !== 'none' && !draft.rooms[roomId as Id] && !old)
      throw new CommandError('Neznámá místnost ' + roomId);
    if (changes.statusId && !costStatuses(draft).some((s) => s.id === changes.statusId))
      throw new CommandError('Neznámý štítek ' + changes.statusId);
    const next: ProcurementState = { ordered: 0, delivered: 0, installed: 0, ...old };
    assign(next, changes);
    const all = (draft.procurement ??= {});
    const rooms = (all[key] ??= {});
    if (next.ordered || next.delivered || next.installed || next.statusId) rooms[roomId] = next;
    else delete rooms[roomId];
    if (!Object.keys(rooms).length) delete all[key];
  },
  z.strictObject({
    key,
    roomId: z.string().min(1).max(40),
    ordered: qty,
    delivered: qty,
    installed: qty,
    statusId: z.string().max(40).nullable().optional(),
  }),
);

const statusInput = z.strictObject({
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(40).optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  step: z.enum(PROCUREMENT_STEPS).optional(),
});
/** Přidá štítek, nebo nahradí stávající se stejným ID. */
export const saveCostStatus = defineCommand<z.infer<typeof statusInput>>(
  'cost.saveStatus',
  (draft, { id, name, color, step }) => {
    const list = [...costStatuses(draft)];
    const status: CostStatus = { id, color, ...(name ? { name } : {}), ...(step ? { step } : {}) };
    const index = list.findIndex((s) => s.id === id);
    if (index < 0 && !name) throw new CommandError('Nový štítek musí mít název.');
    if (index < 0) list.push(status);
    else list[index] = status;
    draft.costStatuses = list;
  },
  statusInput,
);

/** Smaže štítek i z položek. Zapsaná množství zůstanou. */
export const removeCostStatus = defineCommand<{ id: string }>(
  'cost.removeStatus',
  (draft, { id }) => {
    const list = costStatuses(draft);
    if (!list.some((s) => s.id === id)) throw new CommandError('Neznámý štítek ' + id);
    draft.costStatuses = list.filter((s) => s.id !== id);
    for (const [key, rooms] of Object.entries(draft.procurement ?? {})) {
      for (const [roomId, v] of Object.entries(rooms)) {
        if (v.statusId !== id) continue;
        delete v.statusId;
        if (!v.ordered && !v.delivered && !v.installed) delete rooms[roomId];
      }
      if (!Object.keys(rooms).length) delete draft.procurement![key];
    }
  },
  z.strictObject({ id: z.string().min(1).max(40) }),
);
