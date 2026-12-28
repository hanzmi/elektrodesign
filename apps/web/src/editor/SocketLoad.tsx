import { type Id, SOCKET_LOADS, SOCKET_LOAD_TYPES, type SocketLoadType } from '@ed/core';
import { updateDevice } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { SelectField } from './fields';

const MIXED = 'mixed';

/** Typ zatížení zásuvky, celého hnízda nebo vybraných zásuvek; ostatní prvky vynechá. */
export function SocketLoad(props: { ids: Id[] }) {
  const { t } = useTranslation();
  const { project, batch } = useProjectStore();
  const { byCode } = useCatalog();
  const sockets = props.ids.flatMap((id) => {
    const d = project.devices[id];
    return d && byCode.get(d.catalogCode)?.category === 'socket' ? [d] : [];
  });
  if (!sockets.length) return null;
  const used = new Set(sockets.map((d) => d.socketLoad ?? ''));
  const value = used.size > 1 ? MIXED : [...used][0]!;
  const figures = (k: SocketLoadType) => ({
    w: SOCKET_LOADS[k].powerW.toLocaleString('cs-CZ'),
    k: SOCKET_LOADS[k].demandFactor.toLocaleString('cs-CZ'),
  });
  const chosen = SOCKET_LOAD_TYPES.find((k) => k === value);
  const framed = sockets.some((d) => d.placement.kind === 'assembly');
  return (
    <>
      <SelectField
        label={t('socketLoad.label')}
        value={value}
        testId="socket-load"
        options={[
          ...(value === MIXED ? [[MIXED, t('socketLoad.mixed')] as [string, string]] : []),
          ['', t('socketLoad.none')],
          ...SOCKET_LOAD_TYPES.map((k): [string, string] => [
            k,
            t('socketLoad.option', {
              name: t(`socketLoad.type.${k}`),
              ...figures(k),
            }),
          ]),
        ]}
        onChange={(v) => {
          if (v === MIXED) return;
          const socketLoad = (v || null) as SocketLoadType | null;
          batch(
            sockets.map(({ id }) => updateDevice({ id, socketLoad })),
            t('socketLoad.undo'),
          );
        }}
      />
      <p className="hint">
        {chosen && t('socketLoad.values', figures(chosen))} {t('socketLoad.hint')}{' '}
        {framed && t('socketLoad.frameHint')}
      </p>
    </>
  );
}
