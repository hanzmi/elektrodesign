import type { Id } from '@ed/core';
import type { CatalogItem } from '@ed/catalog';
import { linkPort, lvPorts, unlinkPort } from '@ed/lowvoltage';
import { useTranslation } from 'react-i18next';
import { selectRack, showNetworkTab } from '../navigate';
import { useProjectStore } from '../store';

const two = (n: number) => String(n + 1).padStart(2, '0');

/** Připojení datových a televizních portů prvku do racku: kam vedou a výběr volného portu. */
export function LvConnect({ deviceId, item }: { deviceId: Id; item: CatalogItem }) {
  const { t } = useTranslation();
  const { project: p, dispatch, setConnectFor, setMainView } = useProjectStore();
  const count = lvPorts(item);
  const links = Object.values(p.portLinks);
  const rows = (['data', 'coax'] as const).flatMap((kind) =>
    Array.from({ length: count[kind] }, (_, port) => ({ kind, port })),
  );
  const targets = Object.values(p.rackDevices)
    .filter((x) => x.kind === 'patchPanel' || x.kind === 'tvSplitter')
    .map((x) => ({
      ...x,
      name: `${p.racks[x.rackId]?.label || 'Rack'} · ${x.label}`,
      taken: new Set(links.filter((l) => l.rackDeviceId === x.id).map((l) => l.rackPort)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'cs', { numeric: true }));
  const openRack = () => {
    const own = links.find((l) => l.deviceId === deviceId);
    if (own) selectRack(own.rackDeviceId, own.rackPort);
    else showNetworkTab('rack');
    setConnectFor(null);
    setMainView('rack');
  };
  return (
    <div data-testid="lv-connect">
      {rows.map(({ kind, port }) => {
        const own = links.find(
          (l) => l.deviceId === deviceId && l.kind === kind && l.port === port,
        );
        const at = targets.find((x) => x.id === own?.rackDeviceId);
        const options = targets.filter(
          (x) => x.kind === (kind === 'data' ? 'patchPanel' : 'tvSplitter'),
        );
        const set = (value: string) => {
          if (!value) {
            dispatch(unlinkPort({ deviceId, kind, port }));
            return;
          }
          const [rackDeviceId, rackPort] = value.split(':') as [Id, string];
          const target = targets.find((x) => x.id === rackDeviceId)!;
          // propojka do switche zůstane jen v témže racku
          const same = !!own && at?.rackId === target.rackId;
          dispatch(
            linkPort({
              deviceId,
              kind,
              port,
              rackDeviceId,
              rackPort: Number(rackPort),
              switchDeviceId: same ? own.switchDeviceId : null,
              switchPort: same ? own.switchPort : null,
            }),
          );
        };
        return (
          <div key={`${kind}-${port}`}>
            <p className="meta" data-testid="lv-connect-state">
              {own && at
                ? t('link.lv.connected', { target: at.name, port: two(own.rackPort) })
                : t('link.lv.open')}
            </p>
            {options.length > 0 && (
              <label>
                {t(`link.lv.${kind}`, { n: port + 1 })}
                <select
                  data-testid="lv-connect-port"
                  value={own ? `${own.rackDeviceId}:${own.rackPort}` : ''}
                  onChange={(e) => set(e.target.value)}
                >
                  <option value="">{t('link.lv.none')}</option>
                  {options.map((x) => (
                    <optgroup key={x.id} label={x.name}>
                      {Array.from({ length: x.ports }, (_, i) => i)
                        .filter((i) => !x.taken.has(i) || (at?.id === x.id && own?.rackPort === i))
                        .map((i) => (
                          <option key={i} value={`${x.id}:${i}`}>
                            {x.label}.{two(i)}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            )}
            {options.length === 0 && (
              <p className="hint" data-testid="lv-connect-empty">
                {t(`link.lv.empty.${kind}`)}
              </p>
            )}
          </div>
        );
      })}
      <button className="linklike" data-testid="lv-connect-rack" onClick={openRack}>
        {t('menu.openRack')}
      </button>
    </div>
  );
}
