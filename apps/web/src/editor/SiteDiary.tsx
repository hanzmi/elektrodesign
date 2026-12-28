import { NotebookRegular } from '@fluentui/react-icons';
import { useEffect, useRef, useState } from 'react';
import { type DiaryEntry, type Invoice, saveDiaryEntry, deleteDiaryEntry } from '@ed/core';
import { useProjectStore } from '../store';
import { downloadBytes } from '../file';
import './diary.css';

function Photo({ bytes }: { bytes: Uint8Array | undefined }) {
  const [url, set] = useState('');
  useEffect(() => {
    if (!bytes) return;
    const src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }));
    set(src);
    return () => URL.revokeObjectURL(src);
  }, [bytes]);
  return bytes && url ? (
    <a href={url} target="_blank" rel="noopener noreferrer">
      <img src={url} alt="Fotografie ze stavby" />
    </a>
  ) : (
    <span>Fotografie není dostupná</span>
  );
}
const billLabel = (i: Invoice) =>
  i.supplier +
  ' · ' +
  i.number +
  ' · ' +
  (i.amount / 100).toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' });
export function SiteDiary({ disabled }: { disabled: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, edit] = useState<DiaryEntry | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  function cancel() {
    if (busy) return;
    if (editing) {
      if (window.confirm('Zahodit rozepsaný zápis?')) edit(null);
    } else ref.current?.close();
  }
  return (
    <>
      <button
        className="buildings-link"
        disabled={disabled}
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        <NotebookRegular aria-hidden /> Stavební deník
      </button>
      <dialog
        className="site-diary"
        data-mcp-private=""
        aria-label="Stavební deník"
        ref={ref}
        onKeyDown={(e) => e.stopPropagation()}
        onCancel={(e) => {
          e.preventDefault();
          cancel();
        }}
        onClose={() => setOpen(false)}
      >
        {open && (
          <Diary editing={editing} edit={edit} busy={busy} setBusy={setBusy} cancel={cancel} />
        )}
      </dialog>
    </>
  );
}
type Draft = DiaryEntry | 'new' | null;
function Diary({
  editing,
  edit,
  busy,
  setBusy,
  cancel,
}: {
  editing: Draft;
  edit: (d: Draft) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
  cancel: () => void;
}) {
  const project = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const assets = useProjectStore((s) => s.assets);
  const add = useProjectStore((s) => s.addAsset);
  const entries = project.diary ?? [],
    bills = project.invoices ?? [];
  const [photos, setPhotos] = useState<string[]>([]);
  const [pending, setPending] = useState<Record<string, Uint8Array>>({});
  const [error, setError] = useState('');
  const [query, search] = useState('');
  const current = editing === 'new' ? null : editing;
  function start(item: DiaryEntry | 'new') {
    setPhotos(item === 'new' ? [] : item.photos);
    setPending({});
    setError('');
    edit(item);
  }
  const list = entries
    .filter((e) =>
      [
        e.date,
        e.date.split('-').reverse().join('.'),
        e.work,
        e.weather,
        e.crew,
        ...bills.filter((i) => e.invoiceIds.includes(i.id)).map(billLabel),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <>
      <div className="diary-bar">
        <div>
          <small>{project.name}</small>
          <h2>{current ? 'Upravit zápis' : editing ? 'Nový zápis' : 'Stavební deník'}</h2>
        </div>
        <button disabled={busy} onClick={cancel}>
          {editing ? 'Zrušit' : 'Zavřít'}
        </button>
      </div>
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            const data = new FormData(e.currentTarget);
            const read = (key: string) => String(data.get(key) ?? '').trim();
            if (!read('work')) {
              setError('Popište provedené práce.');
              return;
            }
            for (const key of photos) if (pending[key]) add(key, pending[key]!);
            dispatch(
              saveDiaryEntry({
                ...(current ? { id: current.id } : {}),
                date: read('day'),
                crew: read('crew'),
                weather: read('weather'),
                work: read('work'),
                photos,
                invoiceIds: bills
                  .filter((i) => data.getAll('bill').includes(i.id))
                  .map((i) => i.id),
              }),
            );
            edit(null);
            search('');
            setPending({});
          }}
        >
          <div className="diary-row">
            <label>
              Datum
              <input
                name="day"
                type="date"
                required
                max="9999-12-31"
                defaultValue={current?.date ?? new Date().toLocaleDateString('sv-SE')}
              />
            </label>
            <label>
              Počasí
              <input
                name="weather"
                maxLength={120}
                placeholder="Např. jasno, 18 °C"
                defaultValue={current?.weather}
              />
            </label>
          </div>
          <label>
            Pracovníci a firmy
            <input name="crew" maxLength={300} defaultValue={current?.crew} />
          </label>
          <label>
            Provedené práce a poznámky
            <textarea
              name="work"
              required
              maxLength={10000}
              rows={5}
              defaultValue={current?.work}
              placeholder="Co se dnes udělalo, kde a co zbývá dokončit?"
            />
          </label>
          <label>
            Přidat fotografie
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png"
              disabled={busy}
              onChange={async (e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                setBusy(true);
                setError('');
                try {
                  const { photoJpeg } = await import('../import/photo');
                  const next: Record<string, Uint8Array> = {};
                  for (const file of files)
                    next['diary/' + crypto.randomUUID() + '.jpg'] = await photoJpeg(
                      file,
                      1800,
                      0.84,
                    );
                  setPending((p) => ({ ...p, ...next }));
                  setPhotos((p) => [...p, ...Object.keys(next)]);
                } catch {
                  setError('Výběr se nepodařilo přidat. Použijte JPG nebo PNG.');
                } finally {
                  setBusy(false);
                }
              }}
            />
          </label>
          <small>
            {busy
              ? 'Připravuji fotografie…'
              : 'Do projektu se uloží kopie ve formátu JPG s delší stranou nejvýše 1 800 px.'}
          </small>
          <div className="diary-images">
            {photos.map((key) => (
              <div key={key}>
                <Photo bytes={pending[key] ?? assets[key]} />
                <button type="button" onClick={() => setPhotos(photos.filter((k) => k !== key))}>
                  Odebrat
                </button>
              </div>
            ))}
          </div>
          <fieldset>
            <legend>Související faktury</legend>
            {bills.length
              ? bills.map((i) => (
                  <label key={i.id}>
                    <input
                      type="checkbox"
                      name="bill"
                      value={i.id}
                      defaultChecked={current?.invoiceIds.includes(i.id)}
                    />
                    {billLabel(i)}
                  </label>
                ))
              : 'Faktury můžete přidat v Celkovém soupisu a propojit je později.'}
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="primary" disabled={busy}>
            Uložit zápis
          </button>
        </form>
      ) : (
        <>
          <div className="diary-bar">
            <input
              type="search"
              aria-label="Hledat v deníku"
              placeholder="Hledat práce, firmu nebo fakturu"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <button className="primary" onClick={() => start('new')}>
              + Přidat zápis
            </button>
          </div>
          {!list.length && (
            <p>
              {entries.length
                ? 'Žádný zápis neodpovídá hledání.'
                : 'Zaznamenejte první práce na stavbě. K zápisu můžete připojit fotky i faktury.'}
            </p>
          )}
          {list.map((e) => (
            <article key={e.id}>
              <div className="diary-bar">
                <strong>
                  {new Date(e.date + 'T12:00').toLocaleDateString('cs-CZ', { dateStyle: 'full' })}
                </strong>
                <div>
                  <button onClick={() => start(e)}>Upravit</button>{' '}
                  <button
                    onClick={() => {
                      if (
                        window.confirm(
                          'Smazat zápis včetně fotografií? Faktury zůstanou v projektu.',
                        )
                      )
                        dispatch(deleteDiaryEntry({ id: e.id }));
                    }}
                  >
                    Smazat
                  </button>
                </div>
              </div>
              <small>{[e.crew, e.weather].filter(Boolean).join(' · ')}</small>
              <p style={{ whiteSpace: 'pre-wrap' }}>{e.work}</p>
              <div className="diary-images">
                {e.photos.map((key) => (
                  <Photo key={key} bytes={assets[key]} />
                ))}
              </div>
              {bills
                .filter((i) => e.invoiceIds.includes(i.id))
                .map((i) => (
                  <div key={i.id}>
                    Faktura · {billLabel(i)}{' '}
                    {i.attachment && assets[i.attachment.assetId] && (
                      <button
                        onClick={() =>
                          downloadBytes(
                            assets[i.attachment!.assetId]!,
                            i.attachment!.name,
                            'application/pdf',
                          )
                        }
                      >
                        Stáhnout PDF
                      </button>
                    )}
                  </div>
                ))}
            </article>
          ))}
          <small>Pracovní evidence stavby. Zápisy lze zpětně upravovat.</small>
        </>
      )}
    </>
  );
}
