import type { Id } from '@ed/core';
import { actuatorDisconnect } from '../objectActions';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';

/** Odpojí z KNX aktoru všechny prvky; bez připojených prvků se neukáže. */
export function DisconnectButton({ id }: { id: Id }) {
  const off = actuatorDisconnect(
    useProjectStore((s) => s.project),
    id,
  );
  if (!off) return null;
  return (
    <Action
      data-testid="pd-disconnect-all"
      reason={off.refusal ?? undefined}
      hint={off.hint}
      onClick={off.run}
    >
      {off.label}
    </Action>
  );
}
