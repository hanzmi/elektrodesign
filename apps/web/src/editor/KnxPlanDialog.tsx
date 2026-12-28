import { roomChoices } from '@ed/geometry';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components';
import { ROOM_TEMPLATES, TEMPLATE_VARIANTS, type TemplateVariant } from '@ed/catalog';
import { type Id, type Room, createUlidGenerator } from '@ed/core';
import {
  type KnxPlan,
  type KnxPlanItem,
  type SlotMatch,
  knxPlanCommands,
  planKnx,
  selectedKnxItems,
  templatesForRoom,
} from '@ed/electrical';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { knxTexts, slotName, templateName } from '../knxText';
import { useProjectStore } from '../store';

interface RoomChoice {
  /** '' = místnost bez šablony. */
  templateId?: string;
  variant?: TemplateVariant;
  choices?: Record<string, string | null>;
}

/**
 * Návrh KNX (skupinové adresy, klávesy podle šablon, fyzické adresy): náhled s vyřazením
 * jednotlivých položek, uložení jednou vratnou dávkou. Vše počítá `planKnx`.
 */
export function KnxPlanDialog() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button data-testid="knx-plan-open" onClick={() => setOpen(true)}>
        {t('knxPlan.open')}
      </button>
      <Dialog open={open} onOpenChange={(_, d) => !d.open && setOpen(false)}>
        <DialogSurface className="knx-plan-dialog" data-testid="knx-plan-dialog">
          {open && <PlanBody close={() => setOpen(false)} />}
        </DialogSurface>
      </Dialog>
    </>
  );
}

function PlanBody(props: { close: () => void }) {
  const { t } = useTranslation();
  const { project: p, batch } = useProjectStore();
  const { byCode } = useCatalog();
  const [addresses, setAddresses] = useState(true);
  const [bus, setBus] = useState(true);
  const [useTemplates, setUseTemplates] = useState(false);
  const [perRoom, setPerRoom] = useState<Record<Id, RoomChoice>>({});
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());

  const rooms = useMemo(
    () =>
      Object.values(p.rooms).sort((a, b) =>
        `${a.number} ${a.name}`.localeCompare(`${b.number} ${b.name}`, 'cs', { numeric: true }),
      ),
    [p.rooms],
  );
  // pořadí na obrazovce; návrh dál prochází místnosti podle čísla
  const shown = useMemo(
    () => roomChoices(p, t('room.unnamed')).map(({ id, label }) => ({ ...p.rooms[id]!, label })),
    [p, t],
  );
  const templateOf = (r: Room) =>
    perRoom[r.id]?.templateId ?? templatesForRoom(r, ROOM_TEMPLATES).templateId ?? '';
  const itemOf = useMemo(() => (c: string) => byCode.get(c) ?? null, [byCode]);

  const result = useMemo((): { plan: KnxPlan } | { error: string } => {
    try {
      return {
        plan: planKnx(
          p,
          {
            rooms: useTemplates
              ? rooms.flatMap((r) => {
                  const c = perRoom[r.id];
                  const templateId =
                    c?.templateId ?? templatesForRoom(r, ROOM_TEMPLATES).templateId;
                  return templateId
                    ? [
                        {
                          roomId: r.id,
                          templateId,
                          variant: c?.variant ?? 'basic',
                          ...(c?.choices ? { choices: c.choices } : {}),
                        },
                      ]
                    : [];
                })
              : [],
            groupAddresses: addresses ? 'all' : 'none',
            busAddresses: bus,
          },
          { itemOf, ids: createUlidGenerator(), templates: ROOM_TEMPLATES },
        ),
      };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [p, rooms, perRoom, useTemplates, addresses, bus, itemOf]);
  const plan = 'plan' in result ? result.plan : null;
  const texts = knxTexts(p, itemOf);
  const selected = plan ? selectedKnxItems(plan, excluded) : [];

  const setRoom = (id: Id, change: RoomChoice) =>
    setPerRoom((all) => ({ ...all, [id]: { ...all[id], ...change } }));
  const toggle = (keys: string[], on: boolean) => {
    const next = new Set(excluded);
    for (const k of keys)
      if (on) next.delete(k);
      else next.add(k);
    setExcluded(next);
  };
  const apply = () => {
    if (!plan) return;
    batch(knxPlanCommands(plan, excluded), t('knxPlan.undoLabel'));
    if (!useProjectStore.getState().commandError) props.close();
  };

  const groups: [title: string, items: KnxPlanItem[]][] = plan
    ? [
        ['controlLink', plan.items.filter((i) => i.kind === 'controlLink')],
        ['groupAddress', plan.items.filter((i) => i.kind === 'groupAddress')],
        ['bus', plan.items.filter((i) => i.kind === 'busLine' || i.kind === 'busMember')],
      ]
    : [];

  return (
    <DialogBody>
      <DialogTitle>{t('knxPlan.title')}</DialogTitle>
      <DialogContent>
        <p className="hint">{t('knxPlan.hint')}</p>
        {(
          [
            ['groupAddresses', addresses, setAddresses],
            ['busAddresses', bus, setBus],
            ['templates', useTemplates, setUseTemplates],
          ] as const
        ).map(([name, value, set]) => (
          <label className="check" key={name}>
            <input
              type="checkbox"
              data-testid={`knx-plan-${name}`}
              checked={value}
              onChange={(e) => set(e.target.checked)}
            />
            <span>{t(`knxPlan.${name}`)}</span>
          </label>
        ))}

        {useTemplates && (
          <table className="knx-ga" data-testid="knx-plan-rooms">
            <thead>
              <tr>
                <th>{t('knxPlan.room')}</th>
                <th>{t('knxPlan.template')}</th>
                <th>{t('knxPlan.variant')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const match = plan?.rooms.find((x) => x.roomId === r.id);
                const choices = perRoom[r.id]?.choices ?? {};
                const ask = match?.slots.filter(
                  (s) => s.status === 'ambiguous' || s.slotId in choices,
                );
                const missing = match?.slots.filter((s) => s.status === 'missing') ?? [];
                return (
                  <tr key={r.id} data-testid="knx-plan-room">
                    <td>{texts.roomName(r.id)}</td>
                    <td>
                      <select
                        aria-label={`${t('knxPlan.template')} ${texts.roomName(r.id)}`}
                        value={templateOf(r)}
                        onChange={(e) => setRoom(r.id, { templateId: e.target.value, choices: {} })}
                      >
                        <option value="">
                          {t(
                            perRoom[r.id]?.templateId === undefined &&
                              templatesForRoom(r, ROOM_TEMPLATES).options.length > 0
                              ? 'knxPlan.choose'
                              : 'knxPlan.noTemplate',
                          )}
                        </option>
                        {ROOM_TEMPLATES.map((x) => (
                          <option key={x.id} value={x.id}>
                            {templateName(x.id)}
                          </option>
                        ))}
                      </select>
                      {ask?.map((s) => (
                        <SlotSelect
                          key={s.slotId}
                          slot={s}
                          value={choices[s.slotId]}
                          nameOf={texts.optionName}
                          onChange={(v) => {
                            // pozdější sloty stejného druhu závisejí na tomto výběru
                            const next = { ...choices };
                            if (v === undefined) delete next[s.slotId];
                            else next[s.slotId] = v;
                            setRoom(r.id, { choices: next });
                          }}
                        />
                      ))}
                      {missing.length > 0 && (
                        <p className="meta">
                          {t('knxPlan.missing')}:{' '}
                          {missing.map((s) => slotName(s.slotId)).join(', ')}
                        </p>
                      )}
                      {match && match.unmatched.length > 0 && (
                        <p className="meta">
                          {t('knxPlan.unmatched')}:{' '}
                          {match.unmatched
                            .map(
                              (u) =>
                                `${texts.deviceName(u.deviceId)} (${t(`knxTemplate.unmatched.${u.reason}`)})`,
                            )
                            .join(', ')}
                        </p>
                      )}
                    </td>
                    <td>
                      <select
                        aria-label={`${t('knxPlan.variant')} ${texts.roomName(r.id)}`}
                        value={perRoom[r.id]?.variant ?? 'basic'}
                        onChange={(e) =>
                          setRoom(r.id, {
                            variant: e.target.value as TemplateVariant,
                            choices: {},
                          })
                        }
                      >
                        {TEMPLATE_VARIANTS.map((v) => (
                          <option key={v} value={v}>
                            {t(`knxTemplate.variant.${v}`)}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {'error' in result && (
          <p className="error" role="alert" data-testid="knx-plan-error">
            {result.error}
          </p>
        )}
        {plan && plan.conflicts.length > 0 && (
          <>
            <h4>{t('knxPlan.conflicts', { count: plan.conflicts.length })}</h4>
            <ul className="proposal-warnings" data-testid="knx-plan-conflicts">
              {plan.conflicts.map((c) => (
                <li key={`${c.controllerId}:${c.key}:${c.long}`}>{texts.conflictText(c)}</li>
              ))}
            </ul>
          </>
        )}
        {plan && plan.items.length === 0 && (
          <p className="meta" data-testid="knx-plan-empty">
            {t('knxPlan.empty')}
          </p>
        )}
        {groups.map(
          ([title, items]) =>
            items.length > 0 && (
              <details key={title} open data-testid={`knx-plan-group-${title}`}>
                <summary>{t(`knxPlan.${title}`, { count: items.length })}</summary>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={items.every((i) => !excluded.has(i.key))}
                    onChange={(e) =>
                      toggle(
                        items.map((i) => i.key),
                        e.target.checked,
                      )
                    }
                  />
                  <span>{t('knxPlan.all')}</span>
                </label>
                <ul className="knx-ets-list">
                  {items.map((i) => (
                    <li key={i.key}>
                      <label className="check">
                        <input
                          type="checkbox"
                          data-testid="knx-plan-item"
                          checked={!excluded.has(i.key)}
                          onChange={(e) => toggle([i.key], e.target.checked)}
                        />
                        <span>{texts.itemText(i)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </details>
            ),
        )}
        {plan && addresses && plan.skipped.length > 0 && (
          <details>
            <summary>
              {t('knxPlan.skipped')} ({plan.skipped.length})
            </summary>
            <ul className="knx-ets-list">
              {plan.skipped.map((s) => (
                <li key={s.deviceId}>
                  {texts.deviceName(s.deviceId)} – {t(`knxTemplate.skipped.${s.reason}`)}
                </li>
              ))}
            </ul>
          </details>
        )}
      </DialogContent>
      <DialogActions>
        <button
          className="primary"
          data-testid="knx-plan-apply"
          disabled={selected.length === 0}
          onClick={apply}
        >
          {t('knxPlan.apply', { count: selected.length })}
        </button>
        <button data-testid="knx-plan-close" onClick={props.close}>
          {t('knxPlan.close')}
        </button>
      </DialogActions>
    </DialogBody>
  );
}

/** Výběr přístroje pro nejednoznačný slot; vybraný jde změnit nebo slot vynechat. */
function SlotSelect(props: {
  slot: SlotMatch;
  value: string | null | undefined;
  nameOf: (id: Id) => string;
  onChange: (v: string | null | undefined) => void;
}) {
  const { t } = useTranslation();
  const { slot } = props;
  const options = slot.status === 'ambiguous' ? slot.options : slot.matched;
  return (
    <label className="knx-plan-slot">
      {slotName(slot.slotId)}{' '}
      <select
        value={props.value === null ? '-' : (props.value ?? '')}
        onChange={(e) =>
          props.onChange(
            e.target.value === '' ? undefined : e.target.value === '-' ? null : e.target.value,
          )
        }
      >
        <option value="">{t('knxPlan.choose')}</option>
        <option value="-">{t('knxPlan.omit')}</option>
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {props.nameOf(o.deviceId)}
          </option>
        ))}
      </select>
    </label>
  );
}
