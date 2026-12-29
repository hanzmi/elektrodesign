import { closeArea, useNavStore } from '../navigate';
import { BudgetWindow } from './RoomBudgetButton';
import { DiaryWindow } from './SiteDiary';

/** Rozpočet a Řízení stavby otevřené odkazem; nové otevření přijde vždy navrch. */
export function AreaWindows() {
  const { budget, site } = useNavStore((s) => s.areas);
  const windows = [
    budget && {
      n: budget.n,
      window: <BudgetWindow {...budget.at} onClose={() => closeArea('budget')} />,
    },
    site && {
      n: site.n,
      window: (
        <DiaryWindow
          tab={site.at.tab}
          entryId={site.at.entryId}
          onClose={() => closeArea('site')}
        />
      ),
    },
  ];
  return windows
    .flatMap((w) => (w ? [w] : []))
    .sort((a, b) => a.n - b.n)
    .map((w) => <div key={w.n}>{w.window}</div>);
}
