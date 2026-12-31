import {
  CHANGE_STATES,
  type Contract,
  type ContractChange,
  type ContractChangeInput,
  type ContractInput,
  type ContractPayment,
  type ContractPaymentInput,
  type ContractSummary,
  type Id,
  PAYMENT_KINDS,
  acceptedBid,
  contactOf,
  contractDefects,
  contractSummary,
  isCompany,
  removeContract,
  removeContractChange,
  removeContractPayment,
  saveContract,
  saveContractChange,
  saveContractPayment,
  tendersToContract,
  warrantyEnd,
} from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadBytes } from '../file';
import { useProjectStore } from '../store';
import { Action, Switcher } from '../ui/controls';
import { FilterBar, matches } from '../ui/filter';
import { NameField, contactLine } from './Contacts';
import { Handover } from './Handover';
import { attempt } from './attempt';
import { today } from './DiaryForm';
import { Choice, Num, Text } from './diaryRows';
import { money } from './InvoiceBudget';
import { Area, FormEnd, type FormProps, useForm, usePdf } from './siteForm';
import { shortDay } from './siteText';

const FILTERS = ['all', 'draft', 'active', 'done'] as const;
type Editing =
  | { kind: 'contract'; contract: Contract | null; tenderId: Id | null }
  | { kind: 'payment'; contract: Contract; payment: ContractPayment | null }
  | { kind: 'change'; contract: Contract; change: ContractChange | null }
  | { kind: 'handover'; contract: Contract };
type Run = (command: Parameters<typeof attempt>[0]) => void;
const signedMoney = (cents: number) => (cents > 0 ? '+' : '') + money(cents);

/** Smlouvy s dodavateli, jejich platební kalendář a vícepráce. */
export function Contracts({
  onDirty,
  from,
  onStarted,
}: {
  onDirty: (dirty: boolean) => void;
  /** Poptávka, ze které se má rovnou založit smlouva. */
  from: Id | null;
  onStarted: () => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [editing, setEditing] = useState<Editing | null>(
    from && { kind: 'contract', contract: null, tenderId: from },
  );
  const [query, search] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [error, setError] = useState('');
  const run: Run = (command) => setError(attempt(command) ?? '');
  const edit = (next: Editing | null) => {
    onStarted();
    onDirty(false);
    setError('');
    setEditing(next);
  };
  const form: FormProps = {
    onDirty,
    onDone: () => edit(null),
    onBack: (dirty) => {
      if (!dirty || window.confirm(t('tender.leave'))) edit(null);
    },
  };
  if (editing?.kind === 'contract') return <ContractForm {...editing} {...form} />;
  if (editing?.kind === 'payment') return <PaymentForm {...editing} {...form} />;
  if (editing?.kind === 'handover') return <Handover {...editing} {...form} />;
  if (editing) return <ChangeForm {...editing} {...form} />;
  const all = p.contracts ?? [];
  const waiting = tendersToContract(p);
  const day = today();
  const shown = all
    .map((c) => contractSummary(p, c, day))
    .filter((s) => filter === 'all' || s.state === filter)
    .filter(({ contract: c }) =>
      matches(
        query,
        c.name,
        c.supplier,
        c.contact,
        c.number,
        c.note,
        ...[...c.payments, ...c.changes].flatMap((x) => [x.name, x.note]),
      ),
    );
  return (
    <>
      <div className="diary-quick">
        <button
          className="primary"
          onClick={() => edit({ kind: 'contract', contract: null, tenderId: null })}
        >
          {t('contract.add')}
        </button>
      </div>
      {waiting.length > 0 && (
        <section aria-label={t('contract.waiting')}>
          <strong>{t('contract.waiting')}</strong>
          {waiting.map(({ tender, bid }) => (
            <div key={tender.id} className="diary-bar diary-cost">
              <span>
                {tender.name} · {bid.supplier}
                {bid.cents !== null && ` · ${money(bid.cents)} ${t(`bid.vats.${bid.vat}`)}`}
              </span>
              <Action
                small
                onClick={() => edit({ kind: 'contract', contract: null, tenderId: tender.id })}
              >
                {t('contract.fromBid')}
              </Action>
            </div>
          ))}
        </section>
      )}
      {!all.length ? (
        <p>
          {t('contract.none')} {t('contract.intro')}
        </p>
      ) : (
        <div className="diary-bar">
          <FilterBar
            label={t('contract.search')}
            hint={t('contract.searchHint')}
            query={query}
            onQuery={search}
            shown={shown.length}
            total={all.length}
          >
            <Switcher
              label={t('tender.filter')}
              value={filter}
              options={FILTERS.map((k) => [k, t(`contract.filters.${k}`)] as const)}
              onChange={setFilter}
            />
          </FilterBar>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {all.length > 0 && !shown.length && <p>{t('tender.noMatch')}</p>}
      {shown.map((s) => (
        <ContractCard key={s.contract.id} summary={s} run={run} edit={edit} />
      ))}
    </>
  );
}

function ContractCard({
  summary: s,
  run,
  edit,
}: {
  summary: ContractSummary;
  run: Run;
  edit: (next: Editing) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((x) => x.project);
  const assets = useProjectStore((x) => x.assets);
  const c = s.contract;
  const stage = p.siteStages?.find((v) => v.id === c.stageId);
  const file = c.attachment && assets[c.attachment.assetId];
  const vat = t(`bid.vats.${c.vat}`);
  const until = warrantyEnd(c);
  const defects = contractDefects(p, c.id).length;
  const facts = [
    c.number,
    c.signedOn && `${t('contract.signedOn')} ${shortDay(c.signedOn)}`,
    stage && `${t('tender.stage')}: ${stage.name}`,
    c.contact,
    c.warranty && `${t('bid.warranty')}: ${c.warranty}`,
    until &&
      t(until < today() ? 'contract.warrantyOver' : 'contract.warrantyUntil', {
        date: shortDay(until),
      }),
  ].filter(Boolean);
  const sums: [string, string][] = [
    [t('contract.total', { vat }), money(s.totalCents)],
    ...(s.changesCents
      ? [[t('contract.ofChanges'), signedMoney(s.changesCents)] as [string, string]]
      : []),
    [t('contract.paid'), money(s.paidCents)],
    [t('contract.left'), money(s.totalCents - s.paidCents)],
    ...(s.heldCents ? [[t('contract.held'), money(s.heldCents)] as [string, string]] : []),
    ...(c.doneOn
      ? [[t('contract.doneOn'), shortDay(c.doneOn)] as [string, string]]
      : s.endOn
        ? [[t('contract.dueOn'), shortDay(s.endOn)] as [string, string]]
        : []),
  ];
  const warnings = [
    s.late && t('contract.lateWork'),
    s.unknown > 0 && t('contract.unknownPaid', { n: s.unknown }),
    s.pending > 0 &&
      t('contract.pending', { n: s.pending, amount: `${signedMoney(s.pendingCents)} ${vat}` }),
    s.toPlanCents > 0 && t('contract.toPlan', { amount: money(s.toPlanCents) }),
    defects > 0 && t('contract.defects', { n: defects }),
    s.toPlanCents < 0 && t('contract.overPlan', { amount: money(-s.toPlanCents) }),
  ].filter(Boolean);
  return (
    <article aria-label={c.name}>
      <div className="diary-bar">
        <strong>
          {c.name} · {c.supplier}{' '}
          <span className="tender-state" data-state={s.state === 'draft' ? 'toDecide' : 'decided'}>
            {t(`contract.state.${s.state}`)}
          </span>
        </strong>
        <div>
          <Action small onClick={() => edit({ kind: 'payment', contract: c, payment: null })}>
            {t('contract.addPayment')}
          </Action>{' '}
          <Action small onClick={() => edit({ kind: 'change', contract: c, change: null })}>
            {t('contract.addChange')}
          </Action>{' '}
          <Action
            small
            reason={c.signedOn ? undefined : t('contract.notSigned')}
            onClick={() => edit({ kind: 'handover', contract: c })}
          >
            {t('handover.open')}
          </Action>{' '}
          {c.attachment &&
            (file ? (
              <Action
                small
                hint={c.attachment.name}
                onClick={() => downloadBytes(file, c.attachment!.name, 'application/pdf')}
              >
                {t('invoice.download')}
              </Action>
            ) : (
              <small>{t('invoice.missing')}</small>
            ))}{' '}
          <Action
            small
            onClick={() => edit({ kind: 'contract', contract: c, tenderId: c.tenderId })}
          >
            {t('contract.edit')}
          </Action>{' '}
          <Action
            small
            kind="danger"
            onClick={() => {
              if (window.confirm(t('contract.removeAsk', { name: c.name })))
                run(removeContract({ id: c.id }));
            }}
          >
            {t('contract.remove')}
          </Action>
        </div>
      </div>
      {facts.length > 0 && <small>{facts.join(' · ')}</small>}
      <dl className="diary-facts">
        {sums.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {warnings.map((w, i) => (
        <p key={i} className="diary-missing">
          {w}
        </p>
      ))}
      {c.note && <p style={{ whiteSpace: 'pre-wrap' }}>{c.note}</p>}
      {s.payments.length > 0 && <Payments summary={s} run={run} edit={edit} />}
      {c.changes.length > 0 && <Changes contract={c} run={run} edit={edit} />}
    </article>
  );
}

function Payments({
  summary: s,
  run,
  edit,
}: {
  summary: ContractSummary;
  run: Run;
  edit: (next: Editing) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((x) => x.project);
  const c = s.contract;
  const vat = t(`bid.vats.${c.vat}`);
  return (
    <div className="tender-scroll">
      <table className="tender-bids" aria-label={t('contract.payments')}>
        <thead>
          <tr>
            <th>{t('contract.payment')}</th>
            <th>{t('contract.due')}</th>
            <th>{t('contract.amountIn', { vat })}</th>
            <th>{t('bid.stateLabel')}</th>
            <th>{t('bid.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {s.payments.map(({ payment: x, bill, due, state, late }) => {
            const after = p.siteStages?.find((v) => v.id === x.afterStageId);
            const save = (paidOn: string) =>
              run(saveContractPayment({ contractId: c.id, payment: { ...x, paidOn } }));
            return (
              <tr key={x.id}>
                <th scope="row">
                  {x.name}
                  <small>
                    {[
                      t(`contract.kind.${x.kind}`) !== x.name && t(`contract.kind.${x.kind}`),
                      x.note,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </th>
                <td>
                  {due ? shortDay(due) : '—'}
                  {after && <small>{t('contract.afterStage', { name: after.name })}</small>}
                  {late && <small className="diary-missing">{t('contract.late')}</small>}
                </td>
                <td>
                  <strong>{money(x.cents)}</strong>
                </td>
                <td>
                  {t(`contract.paymentState.${state}`)}
                  {x.paidOn && <small>{shortDay(x.paidOn)}</small>}
                  {bill && (
                    <small>
                      {t('contract.billInfo', {
                        number: bill.number,
                        paid: money(bill.paid),
                        amount: money(bill.amount),
                      })}
                    </small>
                  )}
                </td>
                <td className="tender-actions">
                  {!bill &&
                    (x.paidOn ? (
                      <Action small onClick={() => save('')}>
                        {t('contract.unpay')}
                      </Action>
                    ) : (
                      <Action
                        small
                        reason={c.signedOn ? undefined : t('contract.notSigned')}
                        onClick={() => save(today())}
                      >
                        {t('contract.pay')}
                      </Action>
                    ))}
                  <Action small onClick={() => edit({ kind: 'payment', contract: c, payment: x })}>
                    {t('invoice.edit')}
                  </Action>
                  <Action
                    small
                    kind="danger"
                    reason={bill || x.paidOn ? t('contract.settledReason') : undefined}
                    onClick={() => {
                      if (window.confirm(t('contract.removePaymentAsk', { name: x.name })))
                        run(removeContractPayment({ contractId: c.id, paymentId: x.id }));
                    }}
                  >
                    {t('action.delete')}
                  </Action>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Changes({
  contract: c,
  run,
  edit,
}: {
  contract: Contract;
  run: Run;
  edit: (next: Editing) => void;
}) {
  const { t } = useTranslation();
  const vat = t(`bid.vats.${c.vat}`);
  return (
    <div className="tender-scroll">
      <table className="tender-bids" aria-label={t('contract.changes')}>
        <thead>
          <tr>
            <th>{t('contract.change')}</th>
            <th>{t('contract.impact', { vat })}</th>
            <th>{t('contract.days')}</th>
            <th>{t('bid.stateLabel')}</th>
            <th>{t('bid.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {c.changes.map((x) => {
            const save = (state: ContractChange['state']) =>
              run(saveContractChange({ contractId: c.id, change: { ...x, state } }));
            return (
              <tr key={x.id} data-state={x.state}>
                <th scope="row">
                  {x.name}
                  {(x.date || x.note) && (
                    <small>
                      {[x.date && shortDay(x.date), x.note].filter(Boolean).join(' · ')}
                    </small>
                  )}
                </th>
                <td>
                  <strong>{signedMoney(x.cents)}</strong>
                </td>
                <td>{x.days ? (x.days > 0 ? '+' : '') + x.days : '—'}</td>
                <td>{t(`contract.changeState.${x.state}`)}</td>
                <td className="tender-actions">
                  {x.state === 'pending' && (
                    <>
                      <Action small onClick={() => save('approved')}>
                        {t('contract.approve')}
                      </Action>
                      <Action small onClick={() => save('rejected')}>
                        {t('contract.reject')}
                      </Action>
                    </>
                  )}
                  <Action small onClick={() => edit({ kind: 'change', contract: c, change: x })}>
                    {t('invoice.edit')}
                  </Action>
                  <Action
                    small
                    kind="danger"
                    onClick={() => {
                      if (window.confirm(t('contract.removeChangeAsk', { name: x.name })))
                        run(removeContractChange({ contractId: c.id, changeId: x.id }));
                    }}
                  >
                    {t('action.delete')}
                  </Action>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ContractForm({
  contract,
  tenderId,
  onDirty,
  onBack,
  onDone,
}: FormProps & { contract: Contract | null; tenderId: Id | null }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const stages = p.siteStages ?? [];
  const { v, set, dirty, error, setError } = useForm<ContractInput & { price: number | null }>(
    () => {
      if (contract) {
        const { changes, payments, ...head } = contract;
        void [changes, payments];
        return { ...head, price: contract.cents };
      }
      const tender = p.tenders?.find((x) => x.id === tenderId);
      const bid = tender && acceptedBid(tender);
      return {
        name: tender?.name ?? '',
        supplier: bid?.supplier ?? '',
        contact: bid?.contact ?? '',
        number: '',
        signedOn: '',
        dueOn: '',
        doneOn: '',
        stageId: tender?.stageId ?? null,
        tenderId: tender?.id ?? null,
        cents: 1,
        price: bid?.cents ?? null,
        vat: bid?.vat ?? (isCompany(p) ? 'excl' : 'incl'),
        vatPct: bid?.vatPct ?? null,
        warranty: bid?.warranty ?? '',
        warrantyMonths: null,
        handover: '',
        // termín z nabídky je volný text, do data se sám nepřevádí
        note: bid?.delivery ? `${t('bid.delivery')}: ${bid.delivery}` : '',
      };
    },
    onDirty,
  );
  const pdf = usePdf('contracts', v.attachment, (attachment) => set({ attachment }), setError);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (pdf.reading) return;
        const { price, ...head } = v;
        if (!price) return setError(t('contract.noPrice'));
        pdf.store();
        const problem = attempt(saveContract({ ...head, cents: price }));
        if (problem) setError(problem);
        else onDone();
      }}
    >
      <h3>{t(contract ? 'contract.edit' : 'contract.new')}</h3>
      <div className="diary-line">
        <Text
          label={t('contract.name')}
          required
          value={v.name}
          onChange={(name) => set({ name })}
        />
        <NameField
          label={t('bid.supplier')}
          required
          value={v.supplier}
          onChange={(supplier) =>
            set({ supplier, contact: v.contact || contactLine(contactOf(p, supplier)) })
          }
        />
        <Text label={t('bid.contact')} value={v.contact} onChange={(contact) => set({ contact })} />
        <Text
          label={t('contract.number')}
          value={v.number}
          onChange={(number) => set({ number })}
        />
      </div>
      <div className="diary-line">
        <Num
          label={t('contract.price')}
          value={v.price === null ? null : v.price / 100}
          onChange={(n) => set({ price: n ? Math.round(n * 100) : null })}
        />
        <Choice
          label={t('bid.vat')}
          value={v.vat}
          options={(['incl', 'excl'] as const).map((k) => [k, t(`bid.vats.${k}`)] as const)}
          onChange={(vat) => set({ vat })}
        />
        <Num
          label={t('bid.vatPct')}
          value={v.vatPct}
          max={100}
          onChange={(vatPct) => set({ vatPct })}
        />
        {stages.length > 0 && (
          <Choice
            label={t('tender.stage')}
            value={v.stageId ?? ''}
            options={[['', t('tender.noStage')], ...stages.map((s) => [s.id, s.name] as const)]}
            onChange={(stageId) => set({ stageId: stageId || null })}
          />
        )}
      </div>
      <div className="diary-line">
        {(['signedOn', 'dueOn', 'doneOn'] as const).map((k) => (
          <Text
            key={k}
            label={t(`contract.${k}`)}
            type="date"
            value={v[k]}
            onChange={(d) => set({ [k]: d })}
          />
        ))}
        <Text
          label={t('bid.warranty')}
          value={v.warranty}
          onChange={(warranty) => set({ warranty })}
        />
        <Num
          label={t('contract.warrantyMonths')}
          value={v.warrantyMonths}
          max={1200}
          onChange={(n) => set({ warrantyMonths: n ? Math.max(1, Math.round(n)) : null })}
        />
      </div>
      <small>{t('contract.signedHint')}</small>
      <Area label={t('bid.note')} value={v.note} onChange={(note) => set({ note })} />
      {pdf.field(t('contract.file'))}
      <FormEnd
        save={t('contract.save')}
        error={error}
        busy={pdf.reading}
        onBack={() => onBack(dirty)}
      />
    </form>
  );
}

function PaymentForm({
  contract: c,
  payment,
  onDirty,
  onBack,
  onDone,
}: FormProps & { contract: Contract; payment: ContractPayment | null }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const stages = p.siteStages ?? [];
  const left = Math.max(0, contractSummary(p, c, today()).toPlanCents);
  const { v, set, dirty, error, setError } = useForm<ContractPaymentInput>(
    payment ?? {
      name: '',
      kind: c.payments.length ? 'part' : 'deposit',
      cents: left,
      due: '',
      afterStageId: null,
      invoiceId: null,
      paidOn: '',
      note: '',
    },
    onDirty,
  );
  const used = new Set(
    (p.contracts ?? []).flatMap((x) =>
      x.payments.filter((y) => y.id !== payment?.id).map((y) => y.invoiceId),
    ),
  );
  const bills = (p.invoices ?? []).filter((i) => !used.has(i.id));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!v.cents) return setError(t('contract.noAmount'));
        const name = v.name.trim() || t(`contract.kind.${v.kind}`);
        const problem = attempt(saveContractPayment({ contractId: c.id, payment: { ...v, name } }));
        if (problem) setError(problem);
        else onDone();
      }}
    >
      <h3>{t(payment ? 'contract.editPayment' : 'contract.newPayment', { name: c.name })}</h3>
      <div className="diary-line">
        <Choice
          label={t('contract.kindLabel')}
          value={v.kind}
          options={PAYMENT_KINDS.map((k) => [k, t(`contract.kind.${k}`)] as const)}
          onChange={(kind) => set({ kind })}
        />
        <Text
          label={t('contract.paymentName')}
          placeholder={t(`contract.kind.${v.kind}`)}
          value={v.name}
          onChange={(name) => set({ name })}
        />
        <Num
          label={t('contract.amount', { vat: t(`bid.vats.${c.vat}`) })}
          value={v.cents ? v.cents / 100 : null}
          onChange={(n) => set({ cents: Math.round((n ?? 0) * 100) })}
        />
      </div>
      <div className="diary-line">
        {stages.length > 0 && (
          <Choice
            label={t('contract.when')}
            value={v.afterStageId ?? ''}
            options={[
              ['', t('contract.byDate')],
              ...stages.map((s) => [s.id, t('contract.afterStage', { name: s.name })] as const),
            ]}
            onChange={(k) => set({ afterStageId: k || null, ...(k && { due: '' }) })}
          />
        )}
        {!v.afterStageId && (
          <Text
            label={t('contract.due')}
            type="date"
            value={v.due}
            onChange={(due) => set({ due })}
          />
        )}
        {bills.length > 0 && (
          <Choice<string>
            label={t('contract.bill')}
            value={v.invoiceId ?? ''}
            options={[
              ['', t('contract.noBill')],
              ...bills.map((i) => [i.id, `${i.supplier} · ${i.number}`] as const),
            ]}
            onChange={(k) => set({ invoiceId: (k || null) as Id | null, ...(k && { paidOn: '' }) })}
          />
        )}
        {!v.invoiceId && (
          <Text
            label={t('contract.paidOn')}
            type="date"
            value={v.paidOn}
            onChange={(paidOn) => set({ paidOn })}
          />
        )}
      </div>
      <small>{t('contract.billHint')}</small>
      <Area label={t('bid.note')} value={v.note} onChange={(note) => set({ note })} />
      <FormEnd save={t('contract.savePayment')} error={error} onBack={() => onBack(dirty)} />
    </form>
  );
}

function ChangeForm({
  contract: c,
  change,
  onDirty,
  onBack,
  onDone,
}: FormProps & { contract: Contract; change: ContractChange | null }) {
  const { t } = useTranslation();
  /** Znaménko drží zvlášť volba, číslo se zadává vždy kladné. */
  const { v, set, dirty, error, setError } = useForm<
    ContractChangeInput & { sign: 'more' | 'less'; shift: 'later' | 'sooner' }
  >(
    {
      ...(change ?? { name: '', cents: 0, days: 0, state: 'pending', date: today(), note: '' }),
      sign: change && change.cents < 0 ? 'less' : 'more',
      shift: change && change.days < 0 ? 'sooner' : 'later',
    },
    onDirty,
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const { sign, shift, ...rest } = v;
        const cents = Math.abs(v.cents) * (sign === 'less' ? -1 : 1) || 0;
        const days = Math.abs(v.days) * (shift === 'sooner' ? -1 : 1) || 0;
        const problem = attempt(
          saveContractChange({ contractId: c.id, change: { ...rest, cents, days } }),
        );
        if (problem) setError(problem);
        else onDone();
      }}
    >
      <h3>{t(change ? 'contract.editChange' : 'contract.newChange', { name: c.name })}</h3>
      <div className="diary-line">
        <Text
          label={t('contract.changeName')}
          required
          value={v.name}
          onChange={(name) => set({ name })}
        />
        <Choice
          label={t('contract.signLabel')}
          value={v.sign}
          options={(['more', 'less'] as const).map((k) => [k, t(`contract.sign.${k}`)] as const)}
          onChange={(sign) => set({ sign })}
        />
        <Num
          label={t('contract.amount', { vat: t(`bid.vats.${c.vat}`) })}
          value={v.cents ? Math.abs(v.cents) / 100 : null}
          onChange={(n) => set({ cents: Math.round((n ?? 0) * 100) })}
        />
      </div>
      <div className="diary-line">
        <Choice
          label={t('contract.shiftLabel')}
          value={v.shift}
          options={(['later', 'sooner'] as const).map(
            (k) => [k, t(`contract.shift.${k}`)] as const,
          )}
          onChange={(shift) => set({ shift })}
        />
        <Num
          label={t('contract.daysLabel')}
          value={v.days ? Math.abs(v.days) : null}
          max={3650}
          onChange={(n) => set({ days: Math.round(n ?? 0) })}
        />
        <Choice
          label={t('bid.stateLabel')}
          value={v.state}
          options={CHANGE_STATES.map((k) => [k, t(`contract.changeState.${k}`)] as const)}
          onChange={(state) => set({ state })}
        />
        <Text
          label={t('contract.changeDate')}
          type="date"
          value={v.date}
          onChange={(date) => set({ date })}
        />
      </div>
      <Area label={t('bid.note')} value={v.note} onChange={(note) => set({ note })} />
      <FormEnd save={t('contract.saveChange')} error={error} onBack={() => onBack(dirty)} />
    </form>
  );
}
