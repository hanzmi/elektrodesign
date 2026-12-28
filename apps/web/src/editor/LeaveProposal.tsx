import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';

/** Dotaz při odchodu z Výkresu, když je otevřený nepoužitý návrh zapojení nebo tras. */
export function LeaveProposal() {
  const { t } = useTranslation();
  const open = useProjectStore((s) => s.leavingTo !== null);
  const answer = useProjectStore((s) => s.answerLeaving);
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && answer(false)}>
      <DialogSurface data-testid="leave-proposal">
        <DialogBody>
          <DialogTitle>{t('leave.title')}</DialogTitle>
          <DialogContent>{t('leave.text')}</DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={() => answer(false)}>
              {t('leave.stay')}
            </Button>
            <Button onClick={() => answer(true)}>{t('leave.go')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
