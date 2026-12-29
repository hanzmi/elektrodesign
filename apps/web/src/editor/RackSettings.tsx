import { setLowVoltageSettings } from '@ed/lowvoltage';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { SelectField } from './fields';
import { cableOptions } from '../networkCables';
import { ProductPickerButton } from './ProductPickerButton';

export function RackSettings() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  return (
    <section className="knx-line" data-testid="rack-settings">
      <h3>{t('rack.settings')}</h3>
      <div className="knx-line-fields">
        <SelectField
          label={t('rack.assignment.title')}
          value={p.lowVoltage.rackAssignment}
          testId="rack-assignment"
          options={(['perFloor', 'single'] as const).map((v) => [v, t(`rack.assignment.${v}`)])}
          onChange={(v) =>
            dispatch(setLowVoltageSettings({ rackAssignment: v as 'single' | 'perFloor' }))
          }
        />
        <CableTypeField
          label={t('rack.dataCable')}
          value={p.lowVoltage.dataCableType}
          options={cableOptions(p, 'data')}
          testId="rack-data-cable"
          type="data"
          onCommit={(v) => dispatch(setLowVoltageSettings({ dataCableType: v }))}
        />
        <CableTypeField
          label={t('rack.coaxCable')}
          value={p.lowVoltage.coaxCableType}
          options={cableOptions(p, 'coax')}
          testId="rack-coax-cable"
          type="coax"
          onCommit={(v) => dispatch(setLowVoltageSettings({ coaxCableType: v }))}
        />
      </div>
      <p className="hint">{t('rack.cableTypeHint')}</p>
    </section>
  );
}
/** Typ kabelu: nabídka obecných názvů nebo vlastní text; prázdné = nezvoleno. */
function CableTypeField(props: {
  label: string;
  value: string | null;
  options: string[];
  testId: string;
  type: 'data' | 'coax';
  onCommit: (v: string | null) => void;
}) {
  const { t } = useTranslation();
  const listId = `${props.testId}-list`;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? props.value ?? '';
  const commit = () => {
    if (draft === null) return;
    const v = draft.trim() || null;
    setDraft(null);
    if (v !== props.value) props.onCommit(v);
  };
  return (
    <div className="field rack-cable-type">
      <label>
        <span>{props.label}</span>
        <input
          list={listId}
          data-testid={props.testId}
          value={shown}
          placeholder={t('rack.notChosen')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        <datalist id={listId}>
          {props.options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      </label>
      <ProductPickerButton
        place={`cable/${props.type}`}
        testId={`${props.testId}-pick`}
        title={props.label}
        limit={t('picker.limitKind', { kind: t(`picker.cable.${props.type}`) })}
        accept={(r) => r.group === `picker.cable.${props.type}`}
        current={null}
        action={(r) => ({
          label: t('picker.pickCable'),
          reason: r.name === props.value ? t('picker.already') : undefined,
          effect: <p className="hint">{t('picker.pickCableEffect')}</p>,
          run: () => props.onCommit(r.name),
        })}
      >
        {t('picker.openCable')}
      </ProductPickerButton>
    </div>
  );
}
