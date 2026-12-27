import type { Room } from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { routedFor, useRoutingOptions } from './routing';

export function RoomPdf({ room }: { room: Room }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  const { byCode } = useCatalog();
  const [state, set] = useState<'ready' | 'busy' | 'failed' | 'empty'>('ready');
  async function save() {
    set('busy');
    try {
      const { list } = routedFor(project, opts);
      const { exportRoomPdf } = await import('../export/wall-pdf');
      set((await exportRoomPdf({ project, list, byCode, t }, room)) ? 'ready' : 'empty');
    } catch {
      set('failed');
    }
  }
  return (
    <>
      <button disabled={state === 'busy'} onClick={() => void save()}>
        {t(state === 'busy' ? 'wallPdf.working' : 'wallPdf.room')}
      </button>
      {state === 'failed' && <p role="alert">{t('wallPdf.error')}</p>}
      {state === 'empty' && <p role="alert">{t('wallPdf.empty')}</p>}
    </>
  );
}
