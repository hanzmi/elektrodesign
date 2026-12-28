import type { Command } from '@ed/core';
import { useProjectStore } from '../store';

/**
 * Provede příkaz a vrátí důvod odmítnutí, jinak null. `dispatch` chybu jen uloží pro výkres;
 * formulář v okně ji musí ukázat sám a rozepsané údaje nechat.
 */
export function attempt(command: Command): string | null {
  useProjectStore.setState({ commandError: null });
  useProjectStore.getState().dispatch(command);
  const error = useProjectStore.getState().commandError;
  if (error) useProjectStore.setState({ commandError: null });
  return error;
}
