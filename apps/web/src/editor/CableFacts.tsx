import type { CableRow } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { metres, useCableDetail } from './routing';
import { sizingGaps } from '../sizingText';
import './cables.css';

const num = (v: number, digits = 2) => v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Jeden kabel na jednom místě: konce, obvod, jištění, průřez, délka, úbytek a průběh. */
export function CableFacts(props: { row: CableRow; rows: CableRow[] }) {
  const { t } = useTranslation();
  const { row: r } = props;
  const d = useCableDetail(r, props.rows);
  const { sizing } = d;
  const facts: [string, string | null][] = [
    ['ends', `${r.from} → ${r.to}`],
    ['circuit', r.circuit],
    ...(r.kind === 'power'
      ? ([
          [
            'protection',
            [
              d.protection ?? t('cableFacts.unknown'),
              d.rcd && t('cableFacts.rcd', { rcd: d.rcd }),
              d.phase && t('topology.phase', { phase: d.phase }),
            ]
              .filter(Boolean)
              .join(' · '),
          ],
        ] as [string, string][])
      : []),
    ['type', r.cableType ?? t('cables.unknownType')],
    ['section', sizing?.sectionMm2 ? `${num(sizing.sectionMm2)} mm²` : null],
    [
      'length',
      r.lengthMm === null
        ? t('cable.lengthNone')
        : t('cableFacts.lengthOf', {
            m: metres(r.lengthMm),
            reserve: metres(r.reserveMm ?? 0),
          }),
    ],
    [
      'drop',
      sizing &&
        [
          sizing.drop.segmentPct !== null &&
            t('cableFacts.dropOf', {
              own: num(sizing.drop.segmentPct),
              total: sizing.drop.totalPct === null ? '—' : num(sizing.drop.totalPct),
            }),
          sizing.drop.status === null
            ? t('sizing.atStrip')
            : t(`sizing.status.${sizing.drop.status}`),
          sizing.drop.missing.length > 0 &&
            `${t('sizing.missing')} ${sizingGaps(t, sizing.drop.missing, sizing.drop.upstream)}`,
        ]
          .filter(Boolean)
          .join(' · '),
    ],
  ];
  return (
    <div className="cable-facts" data-testid="cable-facts">
      <dl>
        {facts.map(
          ([k, v]) =>
            v && (
              <div key={k} data-fact={k}>
                <dt>{t(`cableFacts.${k}`)}</dt>
                <dd>{v}</dd>
              </div>
            ),
        )}
      </dl>
      <p data-fact="path">
        <span className={`cable-path ${d.path}`}>{t(`cablePath.${d.path}`)}</span>{' '}
        {t(`cablePath.about.${d.path}`)}
      </p>
      {d.parts.length > 0 && (
        <ol data-testid="cable-parts">
          {d.parts.map((x, i) => (
            <li key={i}>
              {[t(`laying.${x.laying}`), x.route, `${metres(x.lengthMm)} m`]
                .filter(Boolean)
                .join(' · ')}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
