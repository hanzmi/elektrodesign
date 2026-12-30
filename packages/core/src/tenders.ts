import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import { type Project, isCompany } from './model';

/**
 * Poptávky a došlé nabídky na celé dodávky a práce. Ceny jednotlivých řádků výkazu drží zvlášť
 * `Project.offers`. Částky jsou v haléřích.
 */
export const BID_STATES = [
  'asked',
  'received',
  'negotiating',
  'accepted',
  'rejected',
  'declined',
] as const;
export type BidState = (typeof BID_STATES)[number];
/** Stavy, které jde nastavit přímo. Přijetí je samostatný krok `tender.decide`. */
export const EDITABLE_BID_STATES = [
  'asked',
  'received',
  'negotiating',
  'rejected',
  'declined',
] as const satisfies readonly BidState[];
/** Nabídky, o kterých se ještě rozhoduje. */
const isOpen = (s: BidState) => s === 'received' || s === 'negotiating';

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const key = z.string().min(1).max(64);
const line = z.string().trim().max(300);
const text = z.string().trim().max(4000);
const day = z.iso.date().or(z.literal(''));
const at = z.iso.datetime();
const cents = z.int().positive().max(1e12).nullable();

const bidFields = {
  supplier: line.min(1),
  contact: line,
  /** Číslo nabídky dodavatele. */
  number: line,
  askedOn: day,
  receivedOn: day,
  validUntil: day,
  /** Celková cena; null = nezadaná. */
  cents,
  /** Zda je `cents` s DPH, nebo bez. */
  vat: z.enum(['incl', 'excl']),
  /** Sazba DPH; null = nezadaná, druhý základ se nedopočítá. */
  vatPct: z.number().min(0).max(100).nullable(),
  /** Termín dodání nebo provedení. */
  delivery: line,
  warranty: line,
  /** Co v ceně není. */
  excluded: text,
  note: text,
  attachment: z
    .strictObject({
      assetId: z.string().regex(/^offers\/[a-f0-9-]{36}\.pdf$/),
      name: z
        .string()
        .max(255)
        .regex(/^[^/\\\p{Cc}]+\.pdf$/iu),
    })
    .optional(),
};
const logSchema = z.strictObject({
  at,
  state: z.enum(BID_STATES),
  cents,
  vat: z.enum(['incl', 'excl']),
});
export const bidSchema = z.strictObject({
  id,
  state: z.enum(BID_STATES),
  ...bidFields,
  /** Vývoj stavu a ceny, od založení. */
  log: z.array(logSchema).min(1),
});
export type Bid = z.infer<typeof bidSchema>;
const bidInput = z.strictObject({
  id: id.optional(),
  state: z.enum(EDITABLE_BID_STATES),
  ...bidFields,
});
export type BidInput = z.infer<typeof bidInput>;

const head = {
  name: line.min(1),
  /** Co se poptává. */
  scope: text,
  stageId: key.nullable(),
  /** Do kdy mají nabídky přijít. */
  due: day,
  note: text,
};
export const tenderSchema = z.strictObject({
  id,
  ...head,
  bids: z
    .array(bidSchema)
    .max(100)
    .refine((b) => new Set(b.map((x) => x.id)).size === b.length, 'Nabídka je dvakrát')
    .refine((b) => b.filter((x) => x.state === 'accepted').length < 2, 'Dvě přijaté nabídky'),
});
export type Tender = z.infer<typeof tenderSchema>;
const tenderInput = z.strictObject({ id: id.optional(), ...head });
export type TenderInput = z.infer<typeof tenderInput>;

export const acceptedBid = (t: Pick<Tender, 'bids'>) => t.bids.find((b) => b.state === 'accepted');

const find = (draft: { tenders?: Tender[] }, tenderId: Id) => {
  const tender = draft.tenders?.find((t) => t.id === tenderId);
  if (!tender) throw new CommandError('Poptávka nenalezena');
  return tender;
};
const logged = (b: Pick<Bid, 'cents' | 'vat'>, state: BidState, when: string) => ({
  at: when,
  state,
  cents: b.cents,
  vat: b.vat,
});

export const saveTender = defineCommand<TenderInput>(
  'tender.save',
  (draft, input, ctx) => {
    const parsed = tenderInput.safeParse(input);
    if (!parsed.success) throw new CommandError('Neplatná poptávka');
    const { id: existing, ...v } = parsed.data;
    if (v.stageId && !draft.siteStages?.some((s) => s.id === v.stageId))
      throw new CommandError('Neznámá etapa');
    if (existing) Object.assign(find(draft, existing), v);
    else (draft.tenders ??= []).push({ id: ctx.ids.next(), ...v, bids: [] });
  },
  tenderInput,
);

export const removeTender = defineCommand<{ id: Id }>(
  'tender.remove',
  (draft, { id: tenderId }) => {
    if (acceptedBid(find(draft, tenderId)))
      throw new CommandError('Poptávka má přijatou nabídku. Nejdřív přijetí zrušte.');
    draft.tenders = draft.tenders!.filter((t) => t.id !== tenderId);
  },
  z.strictObject({ id }),
);

/** Založí nebo upraví nabídku. Změnu stavu nebo ceny zapíše do historie. */
export const saveBid = defineCommand<{ tenderId: Id; bid: BidInput; at: string }>(
  'tender.saveBid',
  (draft, { tenderId, bid, at: when }, ctx) => {
    const parsed = bidInput.safeParse(bid);
    if (!parsed.success || !at.safeParse(when).success) throw new CommandError('Neplatná nabídka');
    const { id: existing, ...v } = parsed.data;
    const tender = find(draft, tenderId);
    if (!existing) {
      tender.bids.push({ ...v, id: ctx.ids.next(), log: [logged(v, v.state, when)] });
      return;
    }
    const index = tender.bids.findIndex((b) => b.id === existing);
    const old = tender.bids[index];
    if (!old) throw new CommandError('Nabídka nenalezena');
    if (old.state === 'accepted')
      throw new CommandError('Nabídka je přijatá. Před úpravou přijetí zrušte.');
    const same = old.state === v.state && old.cents === v.cents && old.vat === v.vat;
    tender.bids[index] = {
      ...v,
      id: existing,
      log: same ? old.log : [...old.log, logged(v, v.state, when)],
    };
  },
  z.strictObject({ tenderId: id, bid: bidInput, at }),
);

export const removeBid = defineCommand<{ tenderId: Id; bidId: Id }>(
  'tender.removeBid',
  (draft, { tenderId, bidId }) => {
    const tender = find(draft, tenderId);
    const bid = tender.bids.find((b) => b.id === bidId);
    if (!bid) throw new CommandError('Nabídka nenalezena');
    if (bid.state === 'accepted')
      throw new CommandError('Nabídka je přijatá. Před smazáním přijetí zrušte.');
    tender.bids = tender.bids.filter((b) => b.id !== bidId);
  },
  z.strictObject({ tenderId: id, bidId: id }),
);

/**
 * Přijme nabídku a ostatní otevřené označí jako nevybrané. `bidId: null` přijetí zruší a vrátí
 * stavy, které tím samým krokem vznikly.
 */
export const decideTender = defineCommand<{ tenderId: Id; bidId: Id | null; at: string }>(
  'tender.decide',
  (draft, { tenderId, bidId, at: when }) => {
    if (!at.safeParse(when).success) throw new CommandError('Neplatné datum rozhodnutí');
    const tender = find(draft, tenderId);
    const current = acceptedBid(tender);
    const set = (b: Bid, state: BidState) => {
      b.state = state;
      b.log.push(logged(b, state, when));
    };
    if (bidId === null) {
      if (!current) throw new CommandError('Poptávka nemá přijatou nabídku');
      if (draft.contracts?.some((c) => c.tenderId === tenderId))
        throw new CommandError('K nabídce je smlouva. Nejdřív ji smažte v části Smlouvy.');
      const decidedAt = current.log.at(-1)!.at;
      for (const b of tender.bids) {
        const before = b.log.at(-2);
        const byDecision = b.state === 'rejected' && b.log.at(-1)!.at === decidedAt;
        if (b === current || (byDecision && before)) set(b, before?.state ?? 'received');
      }
      return;
    }
    const chosen = tender.bids.find((b) => b.id === bidId);
    if (!chosen) throw new CommandError('Nabídka nenalezena');
    if (current) throw new CommandError('Jiná nabídka už je přijatá. Nejdřív přijetí zrušte.');
    if (chosen.cents === null) throw new CommandError('Před přijetím doplňte cenu nabídky.');
    for (const b of tender.bids)
      if (b === chosen) set(b, 'accepted');
      else if (b.state === 'asked' || isOpen(b.state)) set(b, 'rejected');
  },
  z.strictObject({ tenderId: id, bidId: id.nullable(), at }),
);

/** Cena v obou základech; null = nejde určit bez sazby DPH nebo bez ceny. */
export function bidPrice(b: Pick<Bid, 'cents' | 'vat' | 'vatPct'>): {
  net: number | null;
  gross: number | null;
} {
  if (b.cents === null) return { net: null, gross: null };
  const k = b.vatPct === null ? null : 1 + b.vatPct / 100;
  return b.vat === 'incl'
    ? { gross: b.cents, net: k && Math.round(b.cents / k) }
    : { net: b.cents, gross: k && Math.round(b.cents * k) };
}
/** Cena v základu projektu: firma bez DPH, svépomoc s DPH. */
const priceFor = (p: Pick<Project, 'costSettings'>, b: Bid) =>
  bidPrice(b)[isCompany(p) ? 'net' : 'gross'];

export interface BidView {
  bid: Bid;
  compareCents: number | null;
  expired: boolean;
}
export interface TenderSummary {
  tender: Tender;
  state: 'empty' | 'waiting' | 'toDecide' | 'decided' | 'none';
  accepted: Bid | undefined;
  bids: BidView[];
  /** Nejnižší z aspoň dvou porovnatelných otevřených nebo přijatých nabídek. */
  lowestId: Id | null;
  /** Nabídky s cenou, kterou bez sazby DPH nejde srovnat s ostatními. */
  incomparable: Id[];
}
export function tenderSummary(
  p: Pick<Project, 'costSettings'>,
  tender: Tender,
  today: string,
): TenderSummary {
  const accepted = acceptedBid(tender);
  const bids = tender.bids.map((bid) => ({
    bid,
    compareCents: priceFor(p, bid),
    expired: isOpen(bid.state) && !!bid.validUntil && bid.validUntil < today,
  }));
  const live = bids.filter((x) => isOpen(x.bid.state) || x.bid.state === 'accepted');
  const priced = live.flatMap((x) =>
    x.compareCents === null ? [] : [{ id: x.bid.id, cents: x.compareCents }],
  );
  const has = (test: (s: BidState) => boolean) => tender.bids.some((b) => test(b.state));
  return {
    tender,
    accepted,
    state: accepted
      ? 'decided'
      : !tender.bids.length
        ? 'empty'
        : has(isOpen)
          ? 'toDecide'
          : has((s) => s === 'asked')
            ? 'waiting'
            : 'none',
    bids,
    lowestId: priced.length > 1 ? priced.reduce((a, b) => (b.cents < a.cents ? b : a)).id : null,
    incomparable: live
      .filter((x) => x.bid.cents !== null && x.compareCents === null)
      .map((x) => x.bid.id),
  };
}

/** Souhrn všech poptávek. `unknown` = přijaté nabídky, které v součtu chybí kvůli sazbě DPH. */
export function tenderOverview(p: Project) {
  const out = { waiting: 0, toDecide: 0, decided: 0, acceptedCents: 0, unknown: 0 };
  for (const tender of p.tenders ?? []) {
    const { state, accepted } = tenderSummary(p, tender, '');
    if (state === 'waiting' || state === 'toDecide' || state === 'decided') out[state] += 1;
    if (!accepted) continue;
    const cents = priceFor(p, accepted);
    if (cents === null) out.unknown += 1;
    else out.acceptedCents += cents;
  }
  return out;
}

/** Kolik dní předem se připomene konec platnosti nabídky. */
export const BID_NOTICE_DAYS = 14;
/** Termíny nerozhodnutých poptávek: do kdy mají nabídky přijít a kdy končí jejich platnost. */
export function tenderDates(p: Project, today: string) {
  const limit = new Date(Date.parse(today) + BID_NOTICE_DAYS * 864e5).toISOString().slice(0, 10);
  return (p.tenders ?? [])
    .filter((t) => !acceptedBid(t))
    .flatMap((t) => [
      ...(t.due && (!t.bids.length || t.bids.some((b) => b.state === 'asked'))
        ? [{ kind: 'tender' as const, id: t.id as string, name: t.name, date: t.due }]
        : []),
      ...t.bids
        .filter((b) => isOpen(b.state) && b.validUntil && b.validUntil <= limit)
        .map((b) => ({
          kind: 'bid' as const,
          id: b.id as string,
          name: `${t.name} · ${b.supplier}`,
          date: b.validUntil,
        })),
    ]);
}
