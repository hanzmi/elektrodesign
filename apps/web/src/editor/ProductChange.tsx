import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { type PickerRow, pickerRows, productChanges } from '../productPicker';
import { useProjectStore } from '../store';

/** Technické údaje, ve kterých se nový výrobek liší od dosavadního, a co na místě zůstane. */
export function ProductChange({
  code,
  next,
  kept = [],
}: {
  code: string | null | undefined;
  next: PickerRow;
  kept?: string[];
}) {
  const { t } = useTranslation();
  const { byCode } = useCatalog();
  const project = useProjectStore((s) => s.project);
  if (code === next.code) return null;
  const old = pickerRows(project, [...byCode.values()], [], (g) => g).find((r) => r.code === code);
  const show = (v: string | number | boolean | null) =>
    v === null
      ? t('picker.unknown')
      : typeof v === 'boolean'
        ? t(v ? 'picker.yes' : 'picker.no')
        : v.toLocaleString('cs-CZ');
  return (
    <ul className="picker-effect" data-testid="picker-effect">
      {old &&
        productChanges(old, next).map(({ key, from, to }) => (
          <li key={key}>
            {t('picker.change', { name: t(`picker.fact.${key}`), from: show(from), to: show(to) })}
          </li>
        ))}
      {kept.map((text) => (
        <li key={text}>{text}</li>
      ))}
    </ul>
  );
}
