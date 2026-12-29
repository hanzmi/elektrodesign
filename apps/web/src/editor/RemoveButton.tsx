import type { DeleteTarget } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { removalRefusal, removeObjects } from '../objectActions';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';

/** Smazání v detailu objektu; dělá totéž co Delete a místní nabídka. */
export function RemoveButton(props: { of: DeleteTarget; label?: string; testId?: string }) {
  const { t } = useTranslation();
  useProjectStore((s) => s.project);
  return (
    <Action
      kind="danger"
      reason={removalRefusal([props.of]) ?? undefined}
      {...(props.testId && { 'data-testid': props.testId })}
      onClick={() => removeObjects([props.of])}
    >
      {props.label ?? t('action.delete')}
    </Action>
  );
}
