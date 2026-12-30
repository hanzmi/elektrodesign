import { useState } from 'react';
import { readStrip, stripItem } from '../stripTypes';
import { useTranslation } from 'react-i18next';
import { ids } from '../store';
import type { CatalogItem } from '@ed/catalog';
import { toNumber } from '../ui/number';

export function StripForm({
  save,
  close,
  canSwap,
}: {
  /** `swap` = typ se má použít pro výměnu vybraného pásku, ne pro nový. */
  save: (item: CatalogItem, swap: boolean) => void;
  canSwap: boolean;
  close: () => void;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState(''),
    [msg, message] = useState(''),
    [busy, loading] = useState(false);
  const [data, set] = useState<Record<string, string>>({ voltage: '24', kind: 'cct' });
  const cct = data.kind === 'cct';
  const change = (key: string, value: string) => set({ ...data, [key]: value });
  async function load() {
    loading(true);
    try {
      const r = await readStrip(url.trim());
      const next: Record<string, string> = { kind: r.cct ? 'cct' : 'mono' };
      for (const [key, value] of Object.entries(r)) if (value != null) next[key] = String(value);
      if (!['12', '24'].includes(next.voltage ?? '')) next.voltage = '';
      // e-shop uvádí součet obou kanálů: předvyplnit půlku každému a říct to
      const halved: string[] = [];
      const halve = (total: number | undefined, warm: string, cool: string, unit: string) => {
        if (!r.cct || !total || next[warm] || next[cool]) return;
        next[warm] = next[cool] = String(Math.round(total * 50) / 100);
        halved.push(String(total).replace('.', ',') + ' ' + unit);
      };
      halve(r.totalWatts, 'watts', 'coolWatts', 'W/m');
      halve(r.totalLumens, 'lumens', 'coolLumens', 'lm/m');
      set(next);
      message(
        (halved.length
          ? 'E-shop uvádí jen součet obou kanálů (' +
            halved.join(' a ') +
            '), rozdělil jsem ho napůl. '
          : '') +
          'Zkontrolujte typ, hodnoty za metr a cenu včetně DPH. Prázdné údaje doplňte podle výrobce.',
      );
    } catch (e) {
      message((e as Error).message);
    } finally {
      loading(false);
    }
  }
  function field(key: string, label: string) {
    return (
      <label>
        {label}
        <input
          required={key !== 'priceCzk'}
          inputMode="decimal"
          value={data[key] ?? ''}
          onChange={(e) => change(key, e.target.value)}
        />
      </label>
    );
  }
  const n = (key: string) => toNumber(data[key]);
  return (
    <form
      className="strip-form"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          const item = stripItem('LED-' + ids.next(), {
            name: data.name ?? '',
            url: url.trim() || undefined,
            voltage: n('voltage') as 12 | 24,
            priceCzk: data.priceCzk?.trim() ? n('priceCzk') : null,
            profile: {
              watts: n('watts'),
              lumens: n('lumens'),
              ...(cct ? { cool: { watts: n('coolWatts'), lumens: n('coolLumens') } } : {}),
            },
          });
          const by = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
          save(item, by?.value === 'swap');
        } catch {
          message(
            'Zadejte název, kladné hodnoty obou veličin a nezápornou cenu nebo cenu vynechte. Odkaz musí začínat https://.',
          );
        }
      }}
    >
      <h3>Nový typ LED pásku</h3>
      <fieldset disabled={busy}>
        <label>
          Odkaz na e-shop
          <input
            type="url"
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>
        <button type="button" disabled={!url.trim()} onClick={load}>
          {busy ? 'Načítám…' : 'Načíst z e-shopu'}
        </button>
        {msg && <p role="status">{msg}</p>}
        <label>
          Název pásku
          <input
            value={data.name ?? ''}
            required
            maxLength={180}
            onChange={(e) => change('name', e.target.value)}
          />
        </label>
        <div>
          <label>
            Typ
            <select value={data.kind} onChange={(e) => change('kind', e.target.value)}>
              <option value="cct">CCT</option>
              <option value="mono">Jednobarevný</option>
            </select>
          </label>
          <label>
            Napětí
            <select
              required
              value={data.voltage}
              onChange={(e) => change('voltage', e.target.value)}
            >
              <option value="">Vyberte…</option>
              <option value="12">12 V</option>
              <option value="24">24 V</option>
            </select>
          </label>
        </div>
        {cct && <strong>Teplá bílá</strong>}
        <div>
          {field('watts', 'Příkon (W/m)')}
          {field('lumens', 'Tok (lm/m)')}
        </div>
        {cct && (
          <>
            <strong>Studená bílá</strong>
            <div>
              {field('coolWatts', 'Příkon (W/m)')}
              {field('coolLumens', 'Tok (lm/m)')}
            </div>
            <small>Při 100 % se oba kanály sčítají.</small>
          </>
        )}
        {field('priceCzk', 'Cena (Kč/m) · volitelné')}
        <button className="primary">Uložit a umístit</button>{' '}
        {canSwap && <button value="swap">{t('led.swap.saveFor')}</button>}{' '}
        <button type="button" onClick={close}>
          Zrušit
        </button>
      </fieldset>
    </form>
  );
}
