import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import { type Invoice, type Project, isCompany } from './model';
import { acceptedBid, bidPrice } from './tenders';

/**
 * Smlouvy s dodavateli: cena, změny (vícepráce a méněpráce) a platební kalendář. Částky jsou
 * v haléřích a ve stejném základu DPH jako cena smlouvy. Skutečné placení drží faktura, platba
 * na ni jen odkazuje.
 */
export const PAYMENT_KINDS = ['deposit', 'part', 'final', 'retention'] as const;
export const CHANGE_STATES = ['pending', 'approved', 'rejected'] as const;

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const key = z.string().min(1).max(64);
const line = z.string().trim().max(300);
const text = z.string().trim().max(4000);
const day = z.iso.date().or(z.literal(''));
const price = z.int().positive().max(1e12);

const head = {
  /** Předmět smlouvy. */
  name: line.min(1),
  supplier: line.min(1),
  contact: line,
  /** Číslo smlouvy nebo objednávky. */
  number: line,
  /** Den podpisu; prázdné = návrh, který se do součtů nepočítá. */
  signedOn: day,
  /** Sjednaný termín dokončení, bez posunů ze změn. */
  dueOn: day,
  /** Den předání díla. */
  doneOn: day,
  stageId: key.nullable(),
  /** Poptávka, ze které smlouva vznikla. */
  tenderId: id.nullable(),
  cents: price,
  /** Zda jsou částky smlouvy s DPH, nebo bez. */
  vat: z.enum(['incl', 'excl']),
  /** Sazba DPH; null = nezadaná, druhý základ se nedopočítá. */
  vatPct: z.number().min(0).max(100).nullable(),
  /** Záruka slovy ze smlouvy nebo nabídky. */
  warranty: line,
  /** Délka záruky v měsících od předání; null = nezadaná, konec se nehlídá. */
  warrantyMonths: z.int().min(1).max(1200).nullable(),
  /** Co se při předání dostalo: doklady, klíče, příslušenství. */
  handover: text,
  note: text,
  attachment: z
    .strictObject({
      assetId: z.string().regex(/^contracts\/[a-f0-9-]{36}\.pdf$/),
      name: z
        .string()
        .max(255)
        .regex(/^[^/\\\p{Cc}]+\.pdf$/iu),
    })
    .optional(),
};
const changeFields = {
  name: line.min(1),
  /** Dopad na cenu; méněpráce jsou záporné, samotný posun termínu má nulu. */
  cents: z.int().min(-1e12).max(1e12),
  /** O kolik dní se posouvá termín dokončení. */
  days: z.int().min(-3650).max(3650),
  state: z.enum(CHANGE_STATES),
  /** Den dohody nebo zapsání. */
  date: day,
  note: text,
};
const paymentFields = {
  name: line.min(1),
  kind: z.enum(PAYMENT_KINDS),
  cents: price,
  /** Pevná splatnost. Místo ní může být etapa, po které se platí. */
  due: day,
  afterStageId: key.nullable(),
  /** Faktura k platbě; zaplacení se pak bere z ní. */
  invoiceId: id.nullable(),
  /** Den zaplacení platby bez faktury. */
  paidOn: day,
  note: text,
};
const changeSchema = z.strictObject({ id, ...changeFields });
const paymentSchema = z.strictObject({ id, ...paymentFields });
export type ContractChange = z.infer<typeof changeSchema>;
export type ContractPayment = z.infer<typeof paymentSchema>;
const unique = (rows: { id: Id }[]) => new Set(rows.map((r) => r.id)).size === rows.length;
export const contractSchema = z.strictObject({
  id,
  ...head,
  changes: z.array(changeSchema).max(500).refine(unique, 'Změna je dvakrát'),
  payments: z.array(paymentSchema).max(500).refine(unique, 'Platba je dvakrát'),
});
export type Contract = z.infer<typeof contractSchema>;

const contractInput = z.strictObject({ id: id.optional(), ...head });
const changeInput = z.strictObject({ id: id.optional(), ...changeFields });
const paymentInput = z.strictObject({ id: id.optional(), ...paymentFields });
export type ContractInput = z.infer<typeof contractInput>;
export type ContractChangeInput = z.infer<typeof changeInput>;
export type ContractPaymentInput = z.infer<typeof paymentInput>;

const find = (draft: { contracts?: Contract[] }, contractId: Id) => {
  const contract = draft.contracts?.find((c) => c.id === contractId);
  if (!contract) throw new CommandError('Smlouva nenalezena');
  return contract;
};
/** Platba, ke které už existuje doklad nebo peníze. */
const settled = (x: Pick<ContractPayment, 'invoiceId' | 'paidOn'>) => !!x.invoiceId || !!x.paidOn;
const approvedCents = (c: Pick<Contract, 'changes'>) =>
  c.changes.reduce((n, x) => n + (x.state === 'approved' ? x.cents : 0), 0);
const checkTotal = (c: Pick<Contract, 'cents' | 'changes'>) => {
  if (c.cents + approvedCents(c) < 0)
    throw new CommandError('Schválené méněpráce přesahují cenu smlouvy');
};
const checkStage = (p: { siteStages?: { id: string }[] }, stageId: string | null) => {
  if (stageId && !p.siteStages?.some((s) => s.id === stageId))
    throw new CommandError('Neznámá etapa');
};
function put<T extends { id: Id }>(rows: T[], row: T, existing: boolean, missing: string) {
  if (!existing) return void rows.push(row);
  const index = rows.findIndex((x) => x.id === row.id);
  if (index < 0) throw new CommandError(missing);
  rows[index] = row;
}

/** Založí nebo upraví smlouvu; změny a platby mají vlastní příkazy. */
export const saveContract = defineCommand<ContractInput>(
  'contract.save',
  (draft, input, ctx) => {
    const parsed = contractInput.safeParse(input);
    if (!parsed.success) throw new CommandError('Neplatná smlouva');
    const { id: existing, ...v } = parsed.data;
    checkStage(draft, v.stageId);
    if (v.tenderId) {
      const tender = draft.tenders?.find((t) => t.id === v.tenderId);
      if (!tender || !acceptedBid(tender)) throw new CommandError('Poptávka nemá přijatou nabídku');
      if (draft.contracts?.some((c) => c.tenderId === v.tenderId && c.id !== existing))
        throw new CommandError('K poptávce už smlouva je');
    }
    if (v.doneOn && !v.signedOn)
      throw new CommandError('Předané dílo musí mít podepsanou smlouvu. Doplňte datum podpisu.');
    const old = existing && find(draft, existing);
    if (old && !v.signedOn && old.payments.some(settled))
      throw new CommandError('Smlouva má fakturované nebo zaplacené platby, podpis nejde zrušit.');
    const next: Contract = {
      ...v,
      id: existing ?? ctx.ids.next(),
      changes: old ? old.changes : [],
      payments: old ? old.payments : [],
    };
    checkTotal(next);
    put((draft.contracts ??= []), next, !!existing, 'Smlouva nenalezena');
  },
  contractInput,
);

export const removeContract = defineCommand<{ id: Id }>(
  'contract.remove',
  (draft, { id: contractId }) => {
    if (find(draft, contractId).payments.some(settled))
      throw new CommandError('Smlouva má fakturované nebo zaplacené platby, smazat ji nejde.');
    if (draft.defects?.some((x) => x.contractId === contractId))
      throw new CommandError('Ke smlouvě patří vady, nejdřív je od ní odpojte.');
    draft.contracts = draft.contracts!.filter((c) => c.id !== contractId);
  },
  z.strictObject({ id }),
);

export const saveContractChange = defineCommand<{ contractId: Id; change: ContractChangeInput }>(
  'contract.saveChange',
  (draft, { contractId, change }, ctx) => {
    const parsed = changeInput.safeParse(change);
    if (!parsed.success) throw new CommandError('Neplatná změna smlouvy');
    const v = parsed.data;
    if (!v.cents && !v.days) throw new CommandError('Zadejte dopad na cenu nebo na termín');
    const contract = find(draft, contractId);
    put(contract.changes, { ...v, id: v.id ?? ctx.ids.next() }, !!v.id, 'Změna nenalezena');
    checkTotal(contract);
  },
  z.strictObject({ contractId: id, change: changeInput }),
);
export const removeContractChange = defineCommand<{ contractId: Id; changeId: Id }>(
  'contract.removeChange',
  (draft, { contractId, changeId }) => {
    const contract = find(draft, contractId);
    contract.changes = contract.changes.filter((x) => x.id !== changeId);
    checkTotal(contract);
  },
  z.strictObject({ contractId: id, changeId: id }),
);

export const saveContractPayment = defineCommand<{
  contractId: Id;
  payment: ContractPaymentInput;
}>(
  'contract.savePayment',
  (draft, { contractId, payment }, ctx) => {
    const parsed = paymentInput.safeParse(payment);
    if (!parsed.success) throw new CommandError('Neplatná platba');
    const v = parsed.data;
    const contract = find(draft, contractId);
    checkStage(draft, v.afterStageId);
    if (v.due && v.afterStageId)
      throw new CommandError('Zadejte splatnost datem, nebo etapou, ne obojí');
    if (v.invoiceId && v.paidOn)
      throw new CommandError('Platba má fakturu, zaplacení zapište u faktury');
    if (settled(v) && !contract.signedOn)
      throw new CommandError('Smlouva není podepsaná. Nejdřív doplňte datum podpisu.');
    if (v.invoiceId) {
      if (!draft.invoices?.some((i) => i.id === v.invoiceId))
        throw new CommandError('Faktura nenalezena');
      const used = draft.contracts!.some((c) =>
        c.payments.some((x) => x.invoiceId === v.invoiceId && x.id !== v.id),
      );
      if (used) throw new CommandError('Faktura už patří k jiné platbě');
    }
    put(contract.payments, { ...v, id: v.id ?? ctx.ids.next() }, !!v.id, 'Platba nenalezena');
  },
  z.strictObject({ contractId: id, payment: paymentInput }),
);
export const removeContractPayment = defineCommand<{ contractId: Id; paymentId: Id }>(
  'contract.removePayment',
  (draft, { contractId, paymentId }) => {
    const contract = find(draft, contractId);
    const payment = contract.payments.find((x) => x.id === paymentId);
    if (!payment) throw new CommandError('Platba nenalezena');
    if (settled(payment))
      throw new CommandError('Platba je fakturovaná nebo zaplacená. Nejdřív to u ní zrušte.');
    contract.payments = contract.payments.filter((x) => x.id !== paymentId);
  },
  z.strictObject({ contractId: id, paymentId: id }),
);

/** Částka smlouvy v základu projektu: firma bez DPH, svépomoc s DPH; null = chybí sazba. */
export const contractPrice = (
  p: Pick<Project, 'costSettings'>,
  c: Pick<Contract, 'vat' | 'vatPct'>,
  cents: number,
) => bidPrice({ ...c, cents })[isCompany(p) ? 'net' : 'gross'];
/** Zaplacená část faktury v základu smlouvy; null = nejde určit. */
function paidIn(c: Pick<Contract, 'vat' | 'vatPct'>, bill: Invoice): number | null {
  if (c.vat === 'incl' || !bill.paid) return bill.paid;
  const net = bill.net ?? bidPrice({ cents: bill.amount, vat: 'incl', vatPct: c.vatPct }).net;
  return net === null ? null : Math.round((bill.paid * net) / bill.amount);
}
const shift = (date: string, days: number) =>
  date && new Date(Date.parse(date) + days * 864e5).toISOString().slice(0, 10);
/** Stejný den o tolik měsíců později; 31. leden a měsíc navíc je konec února, ne březen. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}
/** Poslední den záruky; prázdné = dílo není předané nebo délka záruky chybí. */
export function warrantyEnd(c: Pick<Contract, 'doneOn' | 'warrantyMonths'>): string {
  return c.doneOn && c.warrantyMonths ? addMonths(c.doneOn, c.warrantyMonths) : '';
}

export interface PaymentView {
  payment: ContractPayment;
  bill: Invoice | undefined;
  /** Datum splatnosti; u platby po etapě plánovaný konec etapy. Prázdné = zatím neznámé. */
  due: string;
  state: 'planned' | 'billed' | 'paid';
  late: boolean;
  /** Kolik zbývá zaplatit s DPH; null = chybí sazba DPH. */
  leftCents: number | null;
}
export interface ContractSummary {
  contract: Contract;
  state: 'draft' | 'active' | 'done';
  /** Schválené změny a cena po nich, v základu smlouvy. */
  changesCents: number;
  totalCents: number;
  /** Změny, o kterých se ještě rozhoduje. */
  pending: number;
  pendingCents: number;
  /** Termín dokončení i se schválenými posuny. */
  endOn: string;
  late: boolean;
  payments: PaymentView[];
  /** Co z ceny v platebním kalendáři chybí; záporné = kalendář cenu přesahuje. */
  toPlanCents: number;
  paidCents: number;
  /** Zaplacené faktury, které v `paidCents` chybí kvůli sazbě DPH. */
  unknown: number;
  /** Dosud nezaplacené pozastávky. */
  heldCents: number;
}
export function contractSummary(
  p: Pick<Project, 'invoices' | 'siteStages'>,
  c: Contract,
  today: string,
): ContractSummary {
  const payments = c.payments.map((payment): PaymentView => {
    const bill = p.invoices?.find((i) => i.id === payment.invoiceId);
    const stage = p.siteStages?.find((s) => s.id === payment.afterStageId);
    // dokud etapa neskončí, platba splatná není, ani když je etapa ve skluzu
    const waits = !!stage?.to && stage.state !== 'done' && stage.to < today;
    const due = payment.due || (waits ? today : (stage?.to ?? ''));
    const paid = bill ? bill.paid >= bill.amount : !!payment.paidOn;
    return {
      payment,
      bill,
      due,
      state: paid ? 'paid' : bill ? 'billed' : 'planned',
      late: !paid && !!c.signedOn && !!due && due < today,
      leftCents: paid
        ? 0
        : bill
          ? bill.amount - bill.paid
          : bidPrice({ ...c, cents: payment.cents }).gross,
    };
  });
  const changesCents = approvedCents(c);
  const totalCents = c.cents + changesCents;
  const pending = c.changes.filter((x) => x.state === 'pending');
  const sum = (rows: readonly { cents: number }[]) => rows.reduce((n, x) => n + x.cents, 0);
  const paid = payments.map((x) =>
    x.bill ? paidIn(c, x.bill) : x.payment.paidOn ? x.payment.cents : 0,
  );
  const endOn = shift(
    c.dueOn,
    c.changes.reduce((n, x) => n + (x.state === 'approved' ? x.days : 0), 0),
  );
  return {
    contract: c,
    state: !c.signedOn ? 'draft' : c.doneOn ? 'done' : 'active',
    changesCents,
    totalCents,
    pending: pending.length,
    pendingCents: sum(pending),
    endOn,
    late: !!c.signedOn && !c.doneOn && !!endOn && endOn < today,
    payments,
    toPlanCents: totalCents - sum(c.payments),
    paidCents: paid.reduce<number>((n, x) => n + (x ?? 0), 0),
    unknown: paid.filter((x) => x === null).length,
    heldCents: sum(
      payments
        .filter((x) => x.payment.kind === 'retention' && x.state !== 'paid')
        .map((x) => x.payment),
    ),
  };
}
const signed = (p: Pick<Project, 'contracts'>) => (p.contracts ?? []).filter((c) => c.signedOn);

/** Přijaté nabídky, ke kterým ještě není smlouva. */
export const tendersToContract = (p: Pick<Project, 'tenders' | 'contracts'>) =>
  (p.tenders ?? []).flatMap((tender) => {
    const bid = acceptedBid(tender);
    return bid && !p.contracts?.some((c) => c.tenderId === tender.id) ? [{ tender, bid }] : [];
  });

/** Souhrn podepsaných smluv v základu projektu. `unknown` = smlouvy bez sazby DPH. */
export function contractOverview(p: Project) {
  const out = { signed: 0, drafts: 0, pending: 0, contractedCents: 0, unknown: 0 };
  for (const c of p.contracts ?? []) {
    out.pending += c.changes.filter((x) => x.state === 'pending').length;
    if (!c.signedOn) {
      out.drafts += 1;
      continue;
    }
    out.signed += 1;
    const cents = contractPrice(p, c, c.cents + approvedCents(c));
    if (cents === null) out.unknown += 1;
    else out.contractedCents += cents;
  }
  return out;
}

export interface OutlookGroup {
  /** `late` = po splatnosti, `RRRR-MM` = měsíc splatnosti, `undated` = bez termínu. */
  when: string;
  cents: number;
  items: { contract: Contract; view: PaymentView }[];
}
/** Co podle podepsaných smluv zbývá zaplatit, s DPH, po měsících splatnosti. */
export function paymentOutlook(p: Project, today: string) {
  const groups = new Map<string, OutlookGroup>();
  let unknown = 0;
  let unplanned = 0;
  const linked = new Set<Id>();
  for (const contract of p.contracts ?? [])
    for (const x of contract.payments) if (x.invoiceId) linked.add(x.invoiceId);
  for (const contract of signed(p)) {
    const s = contractSummary(p, contract, today);
    if (s.toPlanCents > 0) unplanned += 1;
    for (const view of s.payments) {
      if (view.state === 'paid') continue;
      const when = view.late ? 'late' : view.due ? view.due.slice(0, 7) : 'undated';
      const group = groups.get(when) ?? { when, cents: 0, items: [] };
      groups.set(when, group);
      group.items.push({ contract, view });
      if (view.leftCents === null) unknown += 1;
      else group.cents += view.leftCents;
    }
  }
  const rank = (g: OutlookGroup) => (g.when === 'late' ? '0' : g.when === 'undated' ? '9' : '1');
  const list = [...groups.values()].sort((a, b) =>
    (rank(a) + a.when).localeCompare(rank(b) + b.when),
  );
  for (const g of list) g.items.sort((a, b) => a.view.due.localeCompare(b.view.due));
  return {
    groups: list,
    /** Platby bez sazby DPH, v součtech chybí. */
    unknown,
    /** Smlouvy, jejichž cena není v kalendáři celá. */
    unplanned,
    /** Nezaplacený zbytek faktur, které k žádné platbě nepatří. */
    otherBillsCents: (p.invoices ?? [])
      .filter((i) => !linked.has(i.id))
      .reduce((n, i) => n + i.amount - i.paid, 0),
  };
}

/** Kolik dní předem se připomene konec záruky nebo platnosti dokumentu. */
export const DOC_NOTICE_DAYS = 60;
/** Termíny podepsaných smluv: splatnost plateb, dokončení díla a končící záruka. */
export function contractDates(p: Project, today: string) {
  const notice = shift(today, DOC_NOTICE_DAYS);
  return signed(p).flatMap((c) => {
    const s = contractSummary(p, c, today);
    const until = warrantyEnd(c);
    return [
      ...s.payments
        .filter((x) => x.state !== 'paid' && x.due)
        .map((x) => ({
          kind: 'payment' as const,
          id: x.payment.id as string,
          name: `${c.name} · ${x.payment.name}`,
          date: x.due,
        })),
      ...(s.state === 'active' && s.endOn
        ? [{ kind: 'contract' as const, id: c.id as string, name: c.name, date: s.endOn }]
        : []),
      // prošlá záruka už se připomínat nemá, reklamovat z ní nejde
      ...(until && until >= today && until <= notice
        ? [{ kind: 'warranty' as const, id: c.id as string, name: c.name, date: until }]
        : []),
    ];
  });
}
