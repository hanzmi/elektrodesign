import {
  type Bid,
  type BidInput,
  EDITABLE_BID_STATES,
  type Tender,
  type TenderInput,
  type TenderSummary,
  decideTender,
  isCompany,
  removeBid,
  removeTender,
  saveBid,
  saveTender,
  tenderSummary,
} from '@ed/core';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadBytes } from '../file';
import { readPdfFile } from '../pdfFile';
import { useProjectStore } from '../store';
import { Action, Switcher } from '../ui/controls';
import { FilterBar, matches } from '../ui/filter';
import { attempt } from './attempt';
import { today } from './DiaryForm';
import { Choice, Num, Text } from './diaryRows';
import { money } from './InvoiceBudget';
import { shortDay } from './siteText';

const FILTERS = ['all', 'open', 'decided'] as const;
type Editing =
  { kind: 'tender'; tender: Tender | null } | { kind: 'bid'; tender: Tender; bid: Bid | null };
const now = () => new Date().toISOString();

/** Poptávky, oslovení dodavatelé a stav jejich nabídek. */
export function Tenders({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [query, search] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [error, setError] = useState('');
  const all = p.tenders ?? [];
  const run = (command: Parameters<typeof attempt>[0]) => setError(attempt(command) ?? '');
  const edit = (next: Editing | null) => {
    onDirty(false);
    setError('');
    setEditing(next);
  };
  const back = (dirty: boolean) => {
    if (!dirty || window.confirm(t('tender.leave'))) edit(null);
  };
  if (editing?.kind === 'tender')
    return (
      <TenderForm
        value={editing.tender}
        onDirty={onDirty}
        onBack={back}
        onDone={() => edit(null)}
      />
    );
  if (editing)
    return <BidForm {...editing} onDirty={onDirty} onBack={back} onDone={() => edit(null)} />;
  const day = today();
  const shown = all
    .map((tender) => tenderSummary(p, tender, day))
    .filter((s) => filter === 'all' || (filter === 'decided') === (s.state === 'decided'))
    .filter(({ tender: x }) =>
      matches(
        query,
        x.name,
        x.scope,
        x.note,
        ...x.bids.flatMap((b) => [b.supplier, b.contact, b.number, b.note]),
      ),
    );
  return (
    <>
      <div className="diary-quick">
        <button className="primary" onClick={() => edit({ kind: 'tender', tender: null })}>
          {t('tender.add')}
        </button>
      </div>
      {!all.length ? (
        <p>
          {t('tender.none')} {t('tender.note')}
        </p>
      ) : (
        <div className="diary-bar">
          <FilterBar
            label={t('tender.search')}
            hint={t('tender.searchHint')}
            query={query}
            onQuery={search}
            shown={shown.length}
            total={all.length}
          >
            <Switcher
              label={t('tender.filter')}
              value={filter}
              options={FILTERS.map((k) => [k, t(`tender.filters.${k}`)] as const)}
              onChange={setFilter}
            />
          </FilterBar>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {all.length > 0 && !shown.length && <p>{t('tender.noMatch')}</p>}
      {shown.map((s) => (
        <TenderCard key={s.tender.id} summary={s} run={run} edit={edit} />
      ))}
    </>
  );
}

function TenderCard({
  summary: s,
  run,
  edit,
}: {
  summary: TenderSummary;
  run: (command: Parameters<typeof attempt>[0]) => void;
  edit: (next: Editing) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((x) => x.project);
  const assets = useProjectStore((x) => x.assets);
  const x = s.tender;
  const stage = p.siteStages?.find((v) => v.id === x.stageId);
  const facts = [
    stage && `${t('tender.stage')}: ${stage.name}`,
    x.due && `${t('tender.due')} ${shortDay(x.due)}`,
  ].filter(Boolean);
  return (
    <article aria-label={x.name}>
      <div className="diary-bar">
        <strong>
          {x.name}{' '}
          <span className="tender-state" data-state={s.state}>
            {t(`tender.state.${s.state}`, { supplier: s.accepted?.supplier })}
          </span>
        </strong>
        <div>
          <Action small onClick={() => edit({ kind: 'bid', tender: x, bid: null })}>
            {t('bid.add')}
          </Action>{' '}
          <Action small onClick={() => edit({ kind: 'tender', tender: x })}>
            {t('tender.edit')}
          </Action>{' '}
          <Action
            small
            kind="danger"
            reason={s.accepted && t('bid.lockedReason')}
            onClick={() => {
              if (window.confirm(t('tender.removeAsk', { name: x.name })))
                run(removeTender({ id: x.id }));
            }}
          >
            {t('tender.remove')}
          </Action>
        </div>
      </div>
      {facts.length > 0 && <small>{facts.join(' · ')}</small>}
      {[x.scope, x.note].filter(Boolean).map((v, i) => (
        <p key={i} style={{ whiteSpace: 'pre-wrap' }}>
          {v}
        </p>
      ))}
      {s.bids.length > 0 && (
        <div className="tender-scroll">
          <table className="tender-bids">
            <thead>
              <tr>
                <th>{t('bid.supplier')}</th>
                <th>{t('bid.stateLabel')}</th>
                <th>{t(`bid.total.${isCompany(p) ? 'net' : 'gross'}`)}</th>
                <th>{t('bid.validUntil')}</th>
                <th>{t('bid.delivery')}</th>
                <th>{t('bid.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {s.bids.map(({ bid: b, compareCents, expired }) => {
                const accepted = b.state === 'accepted';
                const file = b.attachment && assets[b.attachment.assetId];
                return (
                  <tr key={b.id} data-state={b.state}>
                    <th scope="row">
                      {b.supplier}
                      {b.contact && <small>{b.contact}</small>}
                      {b.excluded && (
                        <small>
                          {t('bid.excluded')}: {b.excluded}
                        </small>
                      )}
                      {b.note && <small>{b.note}</small>}
                    </th>
                    <td>
                      {t(`bid.state.${b.state}`)}
                      <details>
                        <summary>{t('bid.history')}</summary>
                        {b.log.map((l, i) => (
                          <small key={i}>
                            {new Date(l.at).toLocaleDateString('cs-CZ')} {t(`bid.state.${l.state}`)}
                            {l.cents !== null && `, ${money(l.cents)} ${t(`bid.vats.${l.vat}`)}`}
                          </small>
                        ))}
                      </details>
                    </td>
                    <td>
                      {compareCents !== null ? (
                        <strong>{money(compareCents)}</strong>
                      ) : b.cents === null ? (
                        '—'
                      ) : (
                        <>
                          {money(b.cents)} {t(`bid.vats.${b.vat}`)}
                        </>
                      )}
                      {s.lowestId === b.id && <small>{t('bid.lowest')}</small>}
                      {s.incomparable.includes(b.id) && (
                        <small className="diary-missing">{t('bid.noRate')}</small>
                      )}
                    </td>
                    <td>
                      {b.validUntil ? shortDay(b.validUntil) : '—'}
                      {expired && <small className="diary-missing">{t('bid.expired')}</small>}
                    </td>
                    <td>
                      {b.delivery || '—'}
                      {b.warranty && (
                        <small>
                          {t('bid.warranty')}: {b.warranty}
                        </small>
                      )}
                    </td>
                    <td className="tender-actions">
                      {accepted ? (
                        <Action
                          small
                          onClick={() => {
                            if (window.confirm(t('bid.revokeAsk', { name: b.supplier })))
                              run(decideTender({ tenderId: x.id, bidId: null, at: now() }));
                          }}
                        >
                          {t('bid.revoke')}
                        </Action>
                      ) : (
                        !s.accepted && (
                          <Action
                            small
                            reason={b.cents === null ? t('bid.noPrice') : undefined}
                            onClick={() => {
                              if (window.confirm(t('bid.acceptAsk', { name: b.supplier })))
                                run(decideTender({ tenderId: x.id, bidId: b.id, at: now() }));
                            }}
                          >
                            {t('bid.accept')}
                          </Action>
                        )
                      )}
                      <Action
                        small
                        reason={accepted ? t('bid.lockedReason') : undefined}
                        onClick={() => edit({ kind: 'bid', tender: x, bid: b })}
                      >
                        {t('invoice.edit')}
                      </Action>
                      {b.attachment &&
                        (file ? (
                          <Action
                            small
                            hint={b.attachment.name}
                            onClick={() =>
                              downloadBytes(file, b.attachment!.name, 'application/pdf')
                            }
                          >
                            {t('invoice.download')}
                          </Action>
                        ) : (
                          <small>{t('invoice.missing')}</small>
                        ))}
                      <Action
                        small
                        kind="danger"
                        reason={accepted ? t('bid.lockedReason') : undefined}
                        onClick={() => {
                          if (window.confirm(t('bid.removeAsk', { name: b.supplier })))
                            run(removeBid({ tenderId: x.id, bidId: b.id }));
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
      )}
    </article>
  );
}

interface FormProps {
  onDirty: (dirty: boolean) => void;
  onBack: (dirty: boolean) => void;
  onDone: () => void;
}
/** Rozepsaný formulář: hodnoty, důvod odmítnutí a hlášení, že je co ztratit. */
function useForm<T extends object>(initial: T, onDirty: (dirty: boolean) => void) {
  const [v, setV] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const set = (c: Partial<T>) => {
    setV((old) => ({ ...old, ...c }));
    setDirty(true);
    onDirty(true);
  };
  return { v, set, dirty, error, setError };
}

function Area({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label>
      {label}
      <textarea
        rows={3}
        maxLength={4000}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function TenderForm({
  value,
  onDirty,
  onBack,
  onDone,
}: FormProps & {
  value: Tender | null;
}) {
  const { t } = useTranslation();
  const stages = useProjectStore((s) => s.project.siteStages) ?? [];
  const { v, set, dirty, error, setError } = useForm<TenderInput>(
    {
      ...(value ? { id: value.id } : {}),
      name: value?.name ?? '',
      scope: value?.scope ?? '',
      stageId: value?.stageId ?? null,
      due: value?.due ?? '',
      note: value?.note ?? '',
    },
    onDirty,
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const problem = attempt(saveTender(v));
        if (problem) setError(problem);
        else onDone();
      }}
    >
      <div className="diary-line">
        <Text label={t('tender.name')} required value={v.name} onChange={(name) => set({ name })} />
        <Text label={t('tender.due')} type="date" value={v.due} onChange={(due) => set({ due })} />
        {stages.length > 0 && (
          <Choice
            label={t('tender.stage')}
            value={v.stageId ?? ''}
            options={[['', t('tender.noStage')], ...stages.map((s) => [s.id, s.name] as const)]}
            onChange={(stageId) => set({ stageId: stageId || null })}
          />
        )}
      </div>
      <Area label={t('tender.scope')} value={v.scope} onChange={(scope) => set({ scope })} />
      <Area label={t('tender.noteLabel')} value={v.note} onChange={(note) => set({ note })} />
      {error && <p role="alert">{error}</p>}
      <div className="diary-save">
        <button type="submit" className="primary">
          {t('tender.save')}
        </button>
        <button type="button" onClick={() => onBack(dirty)}>
          {t('inspection.back')}
        </button>
      </div>
    </form>
  );
}

const inputOf = ({ log, state, ...b }: Bid): BidInput => {
  void log;
  return { ...b, state: state === 'accepted' ? 'received' : state };
};
const blankBid = (company: boolean): BidInput => ({
  supplier: '',
  contact: '',
  state: 'received',
  number: '',
  askedOn: '',
  receivedOn: today(),
  validUntil: '',
  cents: null,
  vat: company ? 'excl' : 'incl',
  vatPct: null,
  delivery: '',
  warranty: '',
  excluded: '',
  note: '',
});

function BidForm({
  tender,
  bid,
  onDirty,
  onBack,
  onDone,
}: FormProps & { tender: Tender; bid: Bid | null }) {
  const { t } = useTranslation();
  const company = useProjectStore((s) => isCompany(s.project));
  const addAsset = useProjectStore((s) => s.addAsset);
  const { v, set, dirty, error, setError } = useForm<BidInput>(
    bid ? inputOf(bid) : blankBid(company),
    onDirty,
  );
  const [reading, setReading] = useState(false);
  const pending = useRef<Uint8Array | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (reading) return;
        // soubor musí být v projektu dřív než odkaz na něj, jinak by ho automatické uložení minulo
        if (v.attachment && pending.current) addAsset(v.attachment.assetId, pending.current);
        const problem = attempt(saveBid({ tenderId: tender.id, bid: v, at: now() }));
        if (problem) setError(problem);
        else onDone();
      }}
    >
      <h3>{t(bid ? 'bid.edit' : 'bid.new', { name: tender.name })}</h3>
      <div className="diary-line">
        <Text
          label={t('bid.supplier')}
          required
          value={v.supplier}
          onChange={(supplier) => set({ supplier })}
        />
        <Choice
          label={t('bid.stateLabel')}
          value={v.state}
          options={EDITABLE_BID_STATES.map((k) => [k, t(`bid.state.${k}`)] as const)}
          onChange={(state) =>
            set({
              state,
              // datum přijetí se u jen poptané nabídky netvrdí a po příchodu se předvyplní
              ...(state === 'asked' ? { receivedOn: '', askedOn: v.askedOn || today() } : {}),
              ...(state === 'received' && !v.receivedOn ? { receivedOn: today() } : {}),
            })
          }
        />
        <Text label={t('bid.contact')} value={v.contact} onChange={(contact) => set({ contact })} />
      </div>
      <div className="diary-line">
        <Num
          label={t('bid.price')}
          value={v.cents === null ? null : v.cents / 100}
          onChange={(n) => set({ cents: n ? Math.round(n * 100) : null })}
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
        <Text label={t('bid.number')} value={v.number} onChange={(number) => set({ number })} />
      </div>
      <div className="diary-line">
        {(['askedOn', 'receivedOn', 'validUntil'] as const).map((k) => (
          <Text
            key={k}
            label={t(`bid.${k}`)}
            type="date"
            value={v[k]}
            onChange={(d) => set({ [k]: d })}
          />
        ))}
      </div>
      <div className="diary-line">
        <Text
          label={t('bid.delivery')}
          value={v.delivery}
          onChange={(delivery) => set({ delivery })}
        />
        <Text
          label={t('bid.warranty')}
          value={v.warranty}
          onChange={(warranty) => set({ warranty })}
        />
      </div>
      <Area
        label={t('bid.excluded')}
        value={v.excluded}
        onChange={(excluded) => set({ excluded })}
      />
      <Area label={t('bid.note')} value={v.note} onChange={(note) => set({ note })} />
      <label>
        {t('bid.file')}
        <input
          type="file"
          accept="application/pdf,.pdf,image/jpeg,.jpg,.jpeg,image/png,.png"
          disabled={reading}
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            if (!file) return;
            e.currentTarget.value = '';
            setError('');
            setReading(true);
            try {
              const read = await readPdfFile(file);
              if (typeof read === 'string') return setError(t(`invoice.${read}`));
              pending.current = read.bytes;
              set({
                attachment: { name: read.name, assetId: `offers/${crypto.randomUUID()}.pdf` },
              });
            } catch {
              setError(t('invoice.badPdf'));
            } finally {
              setReading(false);
            }
          }}
        />
      </label>
      {reading && <p role="status">{t('bid.reading')}</p>}
      {v.attachment && (
        <p>
          {v.attachment.name}{' '}
          <button
            type="button"
            onClick={() => {
              pending.current = null;
              set({ attachment: undefined });
            }}
          >
            {t('invoice.detach')}
          </button>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="diary-save">
        <button type="submit" className="primary" disabled={reading}>
          {t('bid.save')}
        </button>
        <button type="button" onClick={() => onBack(dirty)}>
          {t('inspection.back')}
        </button>
      </div>
    </form>
  );
}
