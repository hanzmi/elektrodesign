import type { ControlLink, KeyAction, KnxFunction } from '@ed/core';
import {
  type KnxIndex,
  gaDpt,
  keyActionsFor,
  keyBinding,
  keyNames,
  knxSchemeOf,
  linkRole,
  roleDpt,
  setGroupAddress,
  setKeyBinding,
} from '@ed/electrical';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { TextField } from './fields';

/** Úprava povelu klávesy, stejná v okně Připojit k i v záložce KNX. */

const pressOf = (key: number, long: boolean) => key * 2 + Number(long);
export const keyNumbers = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

/** Klávesa a délka stisku; obsazené stisky jiných povelů vybrat nejdou. */
export function KeyPress(props: { link: ControlLink; siblings: ControlLink[]; count: number }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const { link: l } = props;
  return (
    <select
      aria-label={t('knxMember.press')}
      data-testid="key-press"
      value={l.binding ? pressOf(l.binding.key, l.binding.long) : ''}
      onChange={(e) => {
        const v = Number(e.target.value);
        dispatch(
          setKeyBinding({
            id: l.id,
            binding: {
              ...(l.binding ?? keyBinding(1, false, l.function)),
              key: Math.floor(v / 2),
              long: !!(v % 2),
            },
          }),
        );
      }}
    >
      <option disabled value="">
        {t('knxMember.assign')}
      </option>
      {keyNumbers(props.count).flatMap((n) =>
        [false, true].map((v) => (
          <option
            key={pressOf(n, v)}
            value={pressOf(n, v)}
            disabled={props.siblings.some(
              (o) => o.id !== l.id && o.binding?.key === n && o.binding.long === v,
            )}
          >
            {n} · {t(v ? 'knxMember.long' : 'knxMember.short')}
          </option>
        )),
      )}
    </select>
  );
}

/** Povel klávesy a číslo scény. Povel, který cíl neumí, zůstane vidět jen dokud je vybraný. */
export function KeyCommand({ link: l, index }: { link: ControlLink; index: KnxIndex }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const b = l.binding;
  if (!b) return null;
  const known = keyActionsFor(p, index, l.target);
  const actions = known.includes(b.action) ? known : [b.action, ...known];
  const run: KnxFunction | undefined =
    l.target.kind === 'function' ? p.knxFunctions[l.target.functionId] : undefined;
  const scenes =
    run?.kind === 'scenes' ? run.scenes : keyNumbers(64).map((number) => ({ number, name: '' }));
  return (
    <>
      <select
        aria-label={t('knxMember.command')}
        data-testid="key-command"
        value={b.action}
        onChange={(e) => {
          const action = e.target.value as KeyAction;
          dispatch(
            setKeyBinding({
              id: l.id,
              binding: {
                key: b.key,
                long: b.long,
                action,
                ...(action === 'scene' ? { scene: 1 } : {}),
              },
            }),
          );
        }}
      >
        {actions.map((a) => (
          <option key={a} value={a}>
            {keyNames[a]}
          </option>
        ))}
      </select>
      {b.action === 'scene' && (
        <select
          aria-label={t('knxMember.sceneNo')}
          data-testid="key-scene"
          value={b.scene}
          onChange={(e) =>
            dispatch(setKeyBinding({ id: l.id, binding: { ...b, scene: Number(e.target.value) } }))
          }
        >
          {scenes.map((s) => (
            <option value={s.number} key={s.number}>
              {t('knxFn.sceneName', { n: s.number })} {s.name}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

/** Skupinová adresa povelu; odmítnutá hodnota se vrátí na uloženou. */
export function KeyAddress(props: {
  link: ControlLink;
  index: KnxIndex;
  /** Název nové adresy. */
  name: string;
  bare?: boolean;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const [refused, setRefused] = useState(0);
  const { link: l, index } = props;
  const g = index.addressFor(l);
  const label = t('knxMember.addressOf', {
    dpt: g ? (gaDpt(p, g) ?? '?') : roleDpt(knxSchemeOf(p), linkRole(l)),
  });
  return (
    <TextField
      key={refused}
      label={props.bare ? '' : label}
      ariaLabel={label}
      testId="key-address"
      value={g?.address ?? ''}
      onCommit={(address) => {
        dispatch(
          setGroupAddress({
            ...index.addressSlot(l),
            address,
            ...(g ? {} : { name: `${props.name} – ${t(`link.function.${l.function}`)}` }),
          }),
        );
        if (useProjectStore.getState().commandError) setRefused((n) => n + 1);
      }}
    />
  );
}
