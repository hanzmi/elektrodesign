import {
  CONTACT_KINDS,
  type Contact,
  type ContactInput,
  type Directory,
  type Id,
  MENTION_KINDS,
  type Mention,
  directory,
  emptyContact,
  removeContact,
  saveContact,
  validCompanyNo,
} from '@ed/core';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type SiteTab, openArea } from '../navigate';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { FilterBar, matches } from '../ui/filter';
import { attempt } from './attempt';
import { Choice, Text } from './diaryRows';
import { Area, FormEnd, type FormProps, useForm } from './siteForm';
import { shortDay } from './siteText';

const TAB: Partial<Record<Mention['kind'], SiteTab>> = {
  bid: 'tenders',
  contract: 'contracts',
  task: 'stages',
  inspection: 'inspections',
  defect: 'defects',
  care: 'care',
};
/** Kolik záznamů kontaktu se vypíše najednou. */
const SHOWN = 8;
type Entry = Directory['contacts'][number];

/** Adresář firem a lidí; záznamy v projektu si najde podle jména. */
export function Contacts({
  onDirty,
  onOpen,
}: {
  onDirty: (dirty: boolean) => void;
  onOpen: (tab: SiteTab) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { contacts, loose } = useMemo(() => directory(p), [p]);
  const [editing, setEditing] = useState<ContactInput | null>(null);
  const [query, search] = useState('');
  const [error, setError] = useState('');
  const edit = (next: ContactInput | null) => {
    onDirty(false);
    setError('');
    setEditing(next);
  };
  if (editing)
    return (
      <ContactForm
        contact={editing}
        onDirty={onDirty}
        onDone={() => edit(null)}
        onBack={(dirty) => {
          if (!dirty || window.confirm(t('tender.leave'))) edit(null);
        }}
      />
    );
  const run = (command: Parameters<typeof attempt>[0]) => setError(attempt(command) ?? '');
  const shown = contacts.filter(({ contact: c }) =>
    matches(query, c.name, ...c.aliases, c.person, c.trade, c.phone, c.email, c.address, c.note),
  );
  return (
    <>
      <div className="diary-quick">
        <button className="primary" onClick={() => edit(emptyContact())}>
          {t('contact.add')}
        </button>
      </div>
      {contacts.length ? (
        <div className="diary-bar">
          <FilterBar
            label={t('contact.search')}
            hint={t('contact.searchHint')}
            query={query}
            onQuery={search}
            shown={shown.length}
            total={contacts.length}
          />
        </div>
      ) : (
        <p>{t('contact.none')}</p>
      )}
      {error && <p role="alert">{error}</p>}
      {contacts.length > 0 && !shown.length && <p>{t('tender.noMatch')}</p>}
      {shown.map((x) => (
        <ContactCard
          key={x.contact.id}
          entry={x}
          onOpen={onOpen}
          onEdit={() => edit(x.contact)}
          onRemove={() => {
            if (window.confirm(t('contact.removeAsk', { name: x.contact.name })))
              run(removeContact({ id: x.contact.id }));
          }}
        />
      ))}
      {loose.length > 0 && (
        <section aria-label={t('contact.loose')} data-testid="contact-loose">
          <h3>{t('contact.loose')}</h3>
          <p>{t('contact.looseHint')}</p>
          {loose.map((x) => (
            <div key={x.name} className="diary-bar diary-cost">
              <span>
                {x.name} · <small>{counts(x.mentions, t)}</small>
              </span>
              <span className="diary-quick">
                <Action small onClick={() => edit({ ...emptyContact(), name: x.name })}>
                  {t('contact.addLoose')}
                </Action>
                {contacts.length > 0 && (
                  <select
                    aria-label={t('contact.joinTo', { name: x.name })}
                    value=""
                    onChange={(e) => {
                      const c = p.contacts!.find((y) => y.id === e.target.value)!;
                      run(saveContact({ ...c, aliases: [...c.aliases, x.name] }));
                    }}
                  >
                    <option value="">{t('contact.join')}</option>
                    {contacts.map(({ contact: c }) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </span>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

/** Počty záznamů podle druhu, např. „Smlouvy 1 · Faktury 3“. */
const counts = (list: readonly Mention[], t: (key: string) => string) =>
  MENTION_KINDS.flatMap((k) => {
    const n = list.filter((m) => m.kind === k).length;
    return n ? [`${t(`contact.mention.${k}`)} ${n}`] : [];
  }).join(' · ');

function ContactCard({
  entry: { contact: c, mentions },
  onOpen,
  onEdit,
  onRemove,
}: {
  entry: Entry;
  onOpen: (tab: SiteTab) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const open = mentions.filter((m) => m.open).length;
  const go = (m: Mention) => {
    const tab = TAB[m.kind];
    if (tab) onOpen(tab);
    else if (m.kind === 'diary') openArea({ kind: 'site', entryId: m.id as Id });
    else if (m.kind === 'invoice')
      openArea({ kind: 'budget', tab: 'invoices', scope: 'all', invoiceId: m.id as Id });
  };
  const facts = [
    c.person,
    c.address,
    c.companyNo && `${t('contact.companyNo')} ${c.companyNo}`,
    c.vatNo && `${t('contact.vatNo')} ${c.vatNo}`,
    c.licence && `${t('contact.licence')}: ${c.licence}`,
    c.aliases.length > 0 && `${t('contact.aliases')}: ${c.aliases.join(', ')}`,
  ].filter(Boolean);
  return (
    <article aria-label={c.name}>
      <div className="diary-bar">
        <strong>{[c.name, c.trade].filter(Boolean).join(' · ')}</strong>
        <div>
          <Action small onClick={onEdit}>
            {t('contact.edit')}
          </Action>{' '}
          <Action small kind="danger" onClick={onRemove}>
            {t('contact.remove')}
          </Action>
        </div>
      </div>
      {(c.phone || c.email) && (
        <p>
          {c.phone && <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>{c.phone}</a>}
          {c.phone && c.email && ' · '}
          {c.email && (
            <a href={`mailto:${encodeURIComponent(c.email).replace('%40', '@')}`}>{c.email}</a>
          )}
        </p>
      )}
      {facts.length > 0 && <small>{facts.join(' · ')}</small>}
      {!validCompanyNo(c.companyNo) && <p className="diary-missing">{t('contact.badCompanyNo')}</p>}
      {c.note && <p style={{ whiteSpace: 'pre-wrap' }}>{c.note}</p>}
      {mentions.length > 0 && (
        <details>
          <summary>
            {counts(mentions, t)}
            {open > 0 && ` · ${t('contact.open', { n: open })}`}
          </summary>
          <ul className="diary-next">
            {(all ? mentions : mentions.slice(0, SHOWN)).map((m, i) => (
              <li key={i}>
                {[m.date && shortDay(m.date), t(`contact.mention.${m.kind}`), m.label]
                  .filter(Boolean)
                  .join(' · ')}
                {m.open && ` · ${t('contact.isOpen')}`}{' '}
                {(TAB[m.kind] || m.kind === 'diary' || m.kind === 'invoice') && (
                  <button onClick={() => go(m)}>{t('overview.open')}</button>
                )}
              </li>
            ))}
          </ul>
          {!all && mentions.length > SHOWN && (
            <button onClick={() => setAll(true)}>
              {t('contact.more', { n: mentions.length - SHOWN })}
            </button>
          )}
        </details>
      )}
    </article>
  );
}

const FIELDS = [
  'person',
  'trade',
  'phone',
  'email',
  'address',
  'companyNo',
  'vatNo',
  'licence',
] as const;
function ContactForm({
  contact,
  onDirty,
  onBack,
  onDone,
}: FormProps & { contact: ContactInput | Contact }) {
  const { t } = useTranslation();
  const { v, set, dirty, error, setError } = useForm<ContactInput>(contact, onDirty);
  const [aliases, setAliases] = useState(contact.aliases.join('; '));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const problem = attempt(
          saveContact({
            ...v,
            aliases: aliases
              .split(';')
              .map((x) => x.trim())
              .filter(Boolean),
          }),
        );
        if (problem) setError(problem);
        else onDone();
      }}
    >
      <h3>{t(contact.id ? 'contact.edit' : 'contact.new')}</h3>
      <div className="diary-line">
        <Text
          required
          label={t('contact.name')}
          value={v.name}
          onChange={(name) => set({ name })}
        />
        <Choice
          label={t('contact.kind')}
          value={v.kind}
          options={CONTACT_KINDS.map((k) => [k, t(`contact.kinds.${k}`)] as const)}
          onChange={(kind) => set({ kind })}
        />
        {FIELDS.filter((k) => v.kind === 'company' || k !== 'person').map((k) => (
          <Text
            key={k}
            label={t(`contact.${k}`)}
            value={v[k]}
            onChange={(value) => set({ [k]: value })}
          />
        ))}
        <Text
          wide
          label={t('contact.aliasesField')}
          value={aliases}
          maxLength={4000}
          onChange={(value) => {
            setAliases(value);
            set({});
          }}
        />
      </div>
      {!validCompanyNo(v.companyNo) && <p className="diary-missing">{t('contact.badCompanyNo')}</p>}
      <Area label={t('contact.note')} value={v.note} onChange={(note) => set({ note })} />
      <FormEnd save={t('contact.save')} error={error} onBack={() => onBack(dirty)} />
    </form>
  );
}

/** Jména z adresáře pro napovídání v poli; `id` patří do atributu `list`. */
export function NameOptions({ id }: { id: string }) {
  const contacts = useProjectStore((s) => s.project.contacts);
  return (
    <datalist id={id}>
      {contacts?.map((c) => (
        <option key={c.id} value={c.name}>
          {c.trade}
        </option>
      ))}
    </datalist>
  );
}
/** Pole se jménem firmy nebo člověka, které napovídá z adresáře. */
export function NameField(props: Omit<Parameters<typeof Text>[0], 'list' | 'type'>) {
  const id = useId();
  return (
    <>
      <Text {...props} list={id} />
      <NameOptions id={id} />
    </>
  );
}
/** Spojení na kontakt jedním řádkem, pro předvyplnění u nabídky a smlouvy. */
export const contactLine = (c: Contact | undefined) =>
  c ? [c.person, c.phone, c.email].filter(Boolean).join(', ') : '';
